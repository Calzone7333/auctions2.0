// Premium-only content in the browser: past auctions' prices and dates, and full details. The backend decides
// (backend/tests/auction.details.test.js); these check what the visitor sees and which requests are made.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const auth = {};
vi.mock('@/context/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@/components/auction/SaveButton', () => ({ default: () => null }));
vi.mock('@/components/auth/LoginDialog', () => ({ default: ({ open }) => (open ? <p>Login dialog</p> : null) }));
const svc = vi.hoisted(() => ({ list: vi.fn(), members: vi.fn(), getById: vi.fn(), getFull: vi.fn(), filters: vi.fn(), facets: vi.fn() }));
vi.mock('@/services/auctionService', () => ({ auctionService: svc }));
const { default: PropertyDetails } = await import('@/pages/PropertyDetails');
const { rememberAuction, rememberedAuction } = await import('@/utils/authRedirect');
const { default: AuctionCard } = await import('@/components/auction/AuctionCard');
const { default: AuctionBrowser } = await import('@/components/auction/AuctionBrowser');

const CARD = { id: 6, propertyId: 'P6', title: 'Flat in Adyar', category: { slug: 'apartments', name: 'Apartments & Flats' }, city: 'Chennai', bankName: 'Test Bank', status: 'closed',
  reservePrice: null, emdAmount: null, auctionDate: null, auctionTimeKnown: false, auctionEndDate: null, pastLocked: true };
const FULLCARD = { ...CARD, pastLocked: undefined, reservePrice: 4500000, emdAmount: 450000, auctionDate: '2026-05-10T11:00:00+05:30' };
const as = (accountType) => Object.assign(auth, accountType ? { status: 'signedIn', isAuthenticated: true, user: { id: 1, accountType } } : { status: 'signedOut', isAuthenticated: false, user: null });
const page = (items) => ({ data: items, meta: { page: 1, limit: 12, total: items.length, totalPages: 1 } });
beforeEach(() => {
  sessionStorage.clear();
  Object.values(svc).forEach((f) => f.mockReset());
  svc.list.mockResolvedValue(page([CARD])); svc.members.mockResolvedValue(page([FULLCARD]));
  svc.filters.mockResolvedValue({ data: { cities: [], banks: [], categories: [], possession: [] } }); svc.facets.mockResolvedValue({ data: {} });
  svc.getById.mockResolvedValue({ data: { ...CARD, access: 'preview', requires: 'premium', locked: ['pastAuction', 'description', 'documents'] } });
  svc.getFull.mockResolvedValue({ data: { ...FULLCARD, access: 'full', description: 'Second floor flat.', gallery: [], documents: [{ url: 'https://x.example/n.pdf', type: 'pdf' }] } });
});
const Where = () => { const l = useLocation(); return <p>{l.pathname + l.search}</p>; };
const details = () => render(<MemoryRouter initialEntries={['/auctions/6']}><Routes><Route path="/auctions/:id" element={<PropertyDetails />} /><Route path="/pricing" element={<p>Pricing page</p>} /><Route path="/login" element={<Where />} /><Route path="/register" element={<Where />} /></Routes></MemoryRouter>);

describe('Premium lock', () => {
  test('card: a locked past auction says so instead of showing an empty price or date', () => {
    as(null); render(<MemoryRouter><AuctionCard auction={CARD} /></MemoryRouter>);
    expect(screen.getByText('Auction finished')).toBeTruthy(); expect(screen.getByText(/with Premium/)).toBeTruthy(); expect(screen.queryByText('Reserve price')).toBeNull();
  });
  test('details, Free member: offers the plans, never asks for the full details', async () => {
    as('FREE'); details();
    await userEvent.setup().click(await screen.findByRole('button', { name: 'See Premium plans' }));
    expect(screen.getByText('Pricing page')).toBeTruthy(); expect(svc.getFull).not.toHaveBeenCalled();
  });
  test('details, signed out: plans, or log in', async () => {
    as(null); details();
    expect(await screen.findByRole('button', { name: 'See Premium plans' })).toBeTruthy();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Log in' }));
    expect(screen.getByText(`/login?next=${encodeURIComponent('/properties/6')}`)).toBeTruthy(); // back to this auction
  });
  test('details, locked: a blurred placeholder without text, and nothing about the notice but a message', async () => {
    as(null); const { container } = details();
    const ph = await screen.findByTestId('locked-placeholder');
    expect(ph.textContent).toBe(''); expect(ph.getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByRole('heading', { name: 'About this listing' })).toBeTruthy();
    expect(screen.getByText('The sale notice is available to Premium members')).toBeTruthy();
    expect(screen.queryByText(/No description was provided/)).toBeNull(); expect(screen.queryByText(/View sale notice/)).toBeNull();
    expect(container.innerHTML).not.toMatch(/\.pdf|\d+ documents? from/); expect(screen.getByRole('heading', { name: 'Location' })).toBeTruthy();
  });
  test('details, new visitor: Register leads to the plans, and the auction is remembered', async () => {
    as(null); details();
    await userEvent.setup().click((await screen.findAllByRole('button', { name: 'Register to unlock' }))[0]);
    expect(screen.getByText(`/register?next=${encodeURIComponent('/pricing')}`)).toBeTruthy();
    expect(rememberedAuction()).toEqual({ path: '/properties/6', title: 'Flat in Adyar' });
  });
  test('only an auction page of this site is remembered', () => {
    for (const path of ['//evil.example', 'https://evil.example', '/admin', '/properties/..\\x', '/properties/6/../../admin']) { rememberAuction(path, 'x'); expect(rememberedAuction()).toBeNull(); }
  });
  test('details: after signing out the opened content is gone', async () => {
    as('PREMIUM'); const ui = () => <MemoryRouter initialEntries={['/auctions/6']}><Routes><Route path="/auctions/:id" element={<PropertyDetails />} /></Routes></MemoryRouter>;
    const r = render(ui()); await screen.findByText('Second floor flat.');
    expect(screen.getByRole('link', { name: 'Download' })).toBeTruthy();
    as(null); r.rerender(ui());
    expect(screen.queryByText('Second floor flat.')).toBeNull(); expect(r.container.innerHTML).not.toContain('n.pdf');
  });
  test('details, Premium member: everything opens by itself', async () => {
    as('PREMIUM'); details();
    expect(await screen.findByText('Second floor flat.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'See Premium plans' })).toBeNull(); expect(svc.getFull).toHaveBeenCalledTimes(1);
  });
  test('past auctions list: Premium members get prices; others make no member request', async () => {
    const browse = () => render(<MemoryRouter><AuctionBrowser fixedStatus="past" /></MemoryRouter>);
    as('FREE'); const r = browse(); await screen.findByText('Flat in Adyar'); expect(svc.members).not.toHaveBeenCalled(); r.unmount();
    as('PREMIUM'); browse(); await waitFor(() => expect(svc.members).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/45(\.00)? ?L/)).toBeTruthy();
  });
});
