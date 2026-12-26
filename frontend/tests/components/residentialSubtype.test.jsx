// Residential "Property type" filter: checkboxes ↔ URL (?subtype=a,b) ↔ GET /api/auctions params.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import AuctionBrowser from '@/components/auction/AuctionBrowser';
import { normalizeSubtypes } from '@/config/taxonomy';
import { auctionService, LIST_PARAMS } from '@/services/auctionService';

vi.mock('@/services/auctionService', async (orig) => {
  const real = await orig();
  return {
    ...real,
    auctionService: {
      list: vi.fn(async () => ({ success: true, data: [], meta: { page: 1, limit: 12, total: 0, totalPages: 1 } })),
      facets: vi.fn(async () => ({ success: true, data: { residentialSubtypes: [
        { value: 'apartment', label: 'Apartment / Flat', count: 54 },
        { value: 'independent-house', label: 'Independent House', count: 17 },
        { value: 'duplex', label: 'Duplex House', count: 2 },
      ] } })),
      filters: vi.fn(async () => ({
        success: true,
        data: {
          cities: [], banks: [], possession: [],
          categories: [{ value: 'apartments', count: 5 }, { value: 'houses', count: 5 }],
          residentialSubtypes: [
            { value: 'apartment', label: 'Flat', count: 120 },
            { value: 'independent-house', label: 'Independent House', count: 80 },
            { value: 'duplex', label: 'Duplex House', count: 4 },
          ],
        },
      })),
    },
  };
});

function Where() {
  const l = useLocation();
  return <output data-testid="url">{l.search}</output>;
}
const renderAt = (url, props = { fixedFilters: { category: 'residential' } }) => render(
  <MemoryRouter initialEntries={[url]}>
    <AuctionBrowser {...props} />
    <Where />
  </MemoryRouter>,
);
const lastListCall = () => auctionService.list.mock.calls.at(-1)[0];

beforeEach(() => {
  vi.clearAllMocks();
  Element.prototype.scrollIntoView ??= vi.fn(); // not in jsdom; the browser scrolls to the results on page change
});

describe('Residential property type filter', () => {
  test('normalizeSubtypes keeps known values in a fixed order', () => {
    expect(normalizeSubtypes('duplex, apartment,villa,duplex')).toBe('apartment,duplex');
    expect(normalizeSubtypes('')).toBe('');
    expect(normalizeSubtypes(undefined)).toBe('');
    expect(LIST_PARAMS).toContain('subtype');
  });

  test('reads the URL, drops unknown values, and sends the subtype with the other filters', async () => {
    renderAt('/property/residential?subtype=duplex,villa&city=Chennai&page=2');
    const group = await screen.findByRole('group', { name: 'Property type' });
    await waitFor(() => expect(within(group).getByText('2')).toBeTruthy()); // live counts from /catalog/facets
    expect(within(group).getByRole('checkbox', { name: /Duplex House/ }).checked).toBe(true);
    expect(within(group).getByRole('checkbox', { name: /Flat/ }).checked).toBe(false);
    expect(lastListCall()).toMatchObject({ category: 'residential', subtype: 'duplex', city: 'Chennai', page: 2 });
  });

  test('multi-select updates the URL and query, resets the page; Clear removes only the subtype', async () => {
    const user = userEvent.setup();
    renderAt('/property/residential?subtype=duplex&city=Chennai&page=3');
    const group = await screen.findByRole('group', { name: 'Property type' });

    await user.click(within(group).getByRole('checkbox', { name: /Flat/ }));
    await waitFor(() => expect(lastListCall()).toMatchObject({ subtype: 'apartment,duplex', city: 'Chennai', page: 1 }));
    expect(decodeURIComponent(screen.getByTestId('url').textContent)).toContain('subtype=apartment,duplex');

    await user.click(within(group).getByRole('button', { name: 'Clear property type' }));
    await waitFor(() => expect(lastListCall().subtype).toBe(''));
    expect(screen.getByTestId('url').textContent).not.toContain('subtype');
    expect(lastListCall().city).toBe('Chennai');
  });

  test('not shown outside Residential; picking another category drops a stale subtype', async () => {
    const user = userEvent.setup();
    renderAt('/auctions', {});
    await screen.findByLabelText('Category');
    expect(screen.queryByRole('group', { name: 'Property type' })).toBeNull();

    await user.selectOptions(screen.getByLabelText('Category'), 'residential');
    expect(await screen.findByRole('group', { name: 'Property type' })).toBeTruthy();
    await user.click(screen.getByRole('checkbox', { name: /Independent House/ }));
    await waitFor(() => expect(lastListCall()).toMatchObject({ category: 'residential', subtype: 'independent-house' }));

    await user.selectOptions(screen.getByLabelText('Category'), '');
    await waitFor(() => expect(lastListCall().subtype).toBe(''));
    expect(screen.queryByRole('group', { name: 'Property type' })).toBeNull();
  });

  test('counts follow the current tab and filters; all-time counts are the fallback', async () => {
    const { auctionService: svc } = await import('@/services/auctionService');
    renderAt('/property/residential?subtype=duplex&city=Chennai&page=2&sort=price_asc');
    const group = await screen.findByRole('group', { name: 'Property type' });
    await waitFor(() => expect(within(group).getByText('54')).toBeTruthy());
    const sent = svc.facets.mock.calls.at(-1)[0];
    expect(sent).toMatchObject({ category: 'residential', city: 'Chennai', status: 'upcoming' });
    // the real service strips paging, order and the subtype itself before calling the API
    const { auctionService: real } = await vi.importActual('@/services/auctionService');
    const { api } = await import('@/services/api');
    const get = vi.spyOn(api, 'get').mockResolvedValue({ success: true, data: {} });
    await real.facets(sent);
    expect(get).toHaveBeenCalledWith('/catalog/facets', { params: expect.not.objectContaining({ page: expect.anything(), sort: expect.anything(), subtype: expect.anything() }) });
    expect(get.mock.calls.at(-1)[1].params).toMatchObject({ category: 'residential', city: 'Chennai', status: 'upcoming' });
    get.mockRestore();
  });

  test('falls back to /auctions/filters counts when /catalog/facets fails', async () => {
    auctionService.facets.mockRejectedValueOnce(new Error('offline'));
    renderAt('/property/residential');
    const group = await screen.findByRole('group', { name: 'Property type' });
    await waitFor(() => expect(within(group).getByText('120')).toBeTruthy());
  });
});
