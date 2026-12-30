// Pricing in the main navigation: a plain top-level item, built and styled exactly like the other plain items
// (Gold); no special pill, no dropdown, no amounts. #section links still scroll to that section.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const auth = { isAuthenticated: false, user: null, logout: vi.fn() };
vi.mock('@/context/AuthContext', () => ({ useAuth: () => auth }));

const { default: Header } = await import('@/components/layout/Header');
const { default: ScrollToTop } = await import('@/components/layout/ScrollToTop');
const { NAV } = await import('@/config/site');

const renderHeader = (url = '/') => render(<MemoryRouter initialEntries={[url]}><Header /></MemoryRouter>);
const mainNav = () => screen.getByRole('navigation', { name: 'Main' });

beforeEach(() => { auth.isAuthenticated = false; auth.user = null; });

describe('Pricing in the header', () => {
  test('config: a plain item like Gold, last in the menu, with no dropdown and no amount', () => {
    const pricing = NAV.find((i) => i.label === 'Pricing');
    expect(pricing).toEqual({ label: 'Pricing', to: '/pricing' });
    expect(NAV.at(-1)).toBe(pricing);
    expect(JSON.stringify(NAV)).not.toMatch(/₹|highlight/);
  });

  test('desktop: same element and classes as Gold; no menu button', () => {
    renderHeader();
    const pricing = within(mainNav()).getByRole('link', { name: 'Pricing' });
    const gold = within(mainNav()).getByRole('link', { name: 'Gold' });
    expect(pricing.getAttribute('href')).toBe('/pricing');
    expect(pricing.className).toBe(gold.className);
    expect(screen.queryByRole('button', { name: 'Pricing menu' })).toBeNull();
    expect(pricing.textContent).toBe('Pricing');
  });

  test('on /pricing it gets the same active style the other items use', () => {
    renderHeader('/pricing');
    const pricing = within(mainNav()).getByRole('link', { name: 'Pricing' });
    const gold = within(mainNav()).getByRole('link', { name: 'Gold' });
    expect(pricing.className).toMatch(/after:scale-x-100/);
    expect(gold.className).toMatch(/after:scale-x-0/);
  });

  test('mobile menu: Pricing is listed like Gold', async () => {
    renderHeader();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Open menu' }));
    const mobile = screen.getByRole('navigation', { name: 'Mobile' });
    const pricing = within(mobile).getByRole('link', { name: 'Pricing' });
    expect(pricing.className).toBe(within(mobile).getByRole('link', { name: 'Gold' }).className);
  });

  test('ScrollToTop scrolls a #section link to that element', () => {
    const el = document.createElement('div'); el.id = 'plans'; el.scrollIntoView = vi.fn(); document.body.appendChild(el);
    window.scrollTo = vi.fn();
    render(<MemoryRouter initialEntries={['/pricing#plans']}><Routes><Route path="*" element={<ScrollToTop />} /></Routes></MemoryRouter>);
    expect(el.scrollIntoView).toHaveBeenCalled();
    expect(window.scrollTo).not.toHaveBeenCalled();
    el.remove();
  });
});
