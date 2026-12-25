// Admin Add and Edit (auctions, image/notice links, blogs): who can save, the confirm → save → refresh flow, server
// field errors, edit conflicts, and that Delete never exists. Every API is mocked; nothing reaches a database.
import { test, expect, beforeEach, describe } from 'vitest';
import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as fx from './admin.fixtures.jsx';

vi.mock('@/services/authService', async () => (await import('./admin.fixtures.jsx')).authServiceModule);
vi.mock('@/services/auctionService', async () => (await import('./admin.fixtures.jsx')).auctionServiceModule);
vi.mock('@/admin/services/adminService', async () => (await import('./admin.fixtures.jsx')).adminServiceModule);

const { err, adminSession, adminSignedIn, allowWrites, auctionDetail, auctionRecordData, blogRecordData, page, ADMIN } = fx;
const { adminService } = fx.adminServiceModule;
const { AuthProvider } = await import('@/context/AuthContext');
const { ToastProvider } = await import('@/components/ui/Toast');
const { default: AppRoutes } = await import('@/routes/AppRoutes');

const at = fx.makeRender({ AuthProvider, ToastProvider, AppRoutes });
const loc = () => fx.where.location;
const asAdmin = (role = 'ADMIN') => { adminSignedIn({ ...ADMIN, role }); adminSession(); };

beforeEach(() => {
  fx.resetAdminMocks();
  adminService.auction.mockResolvedValue({ data: auctionDetail() });
});

async function fillNewAuction(user) {
  await user.type(await screen.findByLabelText(/^Title/), 'Flat in Velachery');
  await user.type(screen.getByLabelText(/^Property type/), 'Residential Flat');
  await user.type(screen.getByLabelText(/^City/), 'Chennai');
  await user.type(screen.getByLabelText(/^Bank \*?$/), 'Canara Bank');
  await user.type(screen.getByLabelText(/^Reserve price/), '3500000');
  await user.type(screen.getByLabelText(/^Auction starts/), '2027-04-01T11:00');
}

describe('who can save', () => {
  test('with ADMIN_WRITES_APPROVED off, the form explains why and Save is disabled', async () => {
    asAdmin();
    at('/admin/auctions/new');
    expect(await screen.findByText(/switched off until the owner approves it \(ADMIN_WRITES_APPROVED\)/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create auction' }).disabled).toBe(true);
  });

  test('a VIEWER can open the form but not save, even when writes are approved', async () => {
    asAdmin('VIEWER');
    allowWrites();
    at('/admin/auctions/new');
    expect(await screen.findByText(/Your role can view records but not change them/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create auction' }).disabled).toBe(true);
  });
});

describe('add an auction', () => {
  test('validates, confirms, creates, then opens the new record', async () => {
    const user = userEvent.setup();
    asAdmin();
    allowWrites();
    adminService.createAuction.mockResolvedValue({ data: auctionRecordData({ id: 12001 }, { listed: false }) });
    at('/admin/auctions/new');
    expect(await screen.findByRole('button', { name: 'Create auction' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Create auction' }));
    expect(await screen.findByText('6 fields need attention.')).toBeTruthy();
    expect(adminService.createAuction).not.toHaveBeenCalled();

    await fillNewAuction(user);
    await user.click(screen.getByRole('button', { name: 'Create auction' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Create this auction?' });
    expect(within(dialog).getByText(/stays unlisted/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Create auction' }));

    await waitFor(() => expect(loc().pathname).toBe('/admin/auctions/12001'));
    expect(adminService.createAuction).toHaveBeenCalledWith({
      title: 'Flat in Velachery', propertyType: 'Residential Flat', city: 'Chennai', bankName: 'Canara Bank', reservePrice: '3500000', auctionDate: '2027-04-01T11:00', listed: false,
    });
    expect(await screen.findByText('Auction #12001 created (unlisted).')).toBeTruthy();
  });

  test('server field errors appear on the fields; nothing navigates', async () => {
    const user = userEvent.setup();
    asAdmin();
    allowWrites();
    adminService.createAuction.mockRejectedValue(Object.assign(err(400, 'VALIDATION_ERROR', 'Some fields need attention.'), { details: [{ field: 'imageUrl', issue: 'Use a /uploads/… path or an https link on chennaibankauction.com.' }] }));
    at('/admin/auctions/new');
    await fillNewAuction(user);
    await user.click(screen.getByRole('button', { name: 'Create auction' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Create auction' }));
    expect(await screen.findByText(/an https link on chennaibankauction.com/)).toBeTruthy();
    expect(loc().pathname).toBe('/admin/auctions/new');
  });

  test('a duplicate is reported as "Already exists" with the existing ID, without a reload offer; nothing navigates', async () => {
    const user = userEvent.setup();
    asAdmin();
    allowWrites();
    adminService.createAuction.mockRejectedValue(err(409, 'ADMIN_DUPLICATE_AUCTION', 'An auction with the same bank, title and auction date already exists (ID 4521). Nothing was saved.'));
    at('/admin/auctions/new');
    await fillNewAuction(user);
    await user.click(screen.getByRole('button', { name: 'Create auction' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Create auction' }));
    expect(await screen.findByText('Already exists')).toBeTruthy();
    expect(screen.getByText(/already exists \(ID 4521\)/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reload the latest version' })).toBeNull();
    expect(loc().pathname).toBe('/admin/auctions/new');
  });
});

describe('edit an auction', () => {
  test('sends only the changed fields with the version, after showing old → new', async () => {
    const user = userEvent.setup();
    asAdmin();
    allowWrites();
    adminService.updateAuction.mockResolvedValue({ data: { record: auctionRecordData(), changed: ['title', 'reservePrice'] } });
    at('/admin/auctions/101/edit');
    const title = await screen.findByLabelText(/^Title/);
    await user.clear(title);
    await user.type(title, 'Flat in Tambaram West');
    const price = screen.getByLabelText(/^Reserve price/);
    await user.clear(price);
    await user.type(price, '2400000');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Save 2 changes?' });
    expect(within(dialog).getByText('Flat in Tambaram')).toBeTruthy(); // the old value
    expect(within(dialog).getByText('Flat in Tambaram West')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(loc().pathname).toBe('/admin/auctions/101'));
    expect(adminService.updateAuction).toHaveBeenCalledWith(101, '2026-12-09 10:00:00.000000', { title: 'Flat in Tambaram West', reservePrice: '2400000' });
    expect(await screen.findByText('Saved 2 changes to auction #101.')).toBeTruthy();
  });

  test('a conflict offers to reload the latest version, which refills the form', async () => {
    const user = userEvent.setup();
    asAdmin();
    allowWrites();
    adminService.updateAuction.mockRejectedValue(err(409, 'ADMIN_EDIT_CONFLICT', 'Someone else changed this auction after you opened it.'));
    at('/admin/auctions/101/edit');
    const title = await screen.findByLabelText(/^Title/);
    await user.type(title, ' X');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Someone else saved first')).toBeTruthy();
    adminService.auctionRecord.mockResolvedValue({ data: auctionRecordData({ version: '2026-12-25 10:00:00.000000' }, { title: 'Title saved by someone else' }) });
    await user.click(screen.getByRole('button', { name: 'Reload the latest version' }));
    expect((await screen.findByDisplayValue('Title saved by someone else'))).toBeTruthy();
  });
});

describe('auction page actions', () => {
  test('publish asks first, sends listed with the version, then refreshes; Delete stays disabled', async () => {
    const user = userEvent.setup();
    asAdmin('SUPER_ADMIN');
    allowWrites();
    adminService.auction.mockResolvedValue({ data: auctionDetail({ listed: false }) });
    adminService.updateAuction.mockResolvedValue({ data: { record: auctionRecordData(), changed: ['listed'] } });
    at('/admin/auctions/101');
    const publish = await screen.findByRole('button', { name: 'Publish' });
    await waitFor(() => expect(publish.disabled).toBe(false));
    expect(screen.getByRole('button', { name: 'Delete' }).disabled).toBe(true);
    await user.click(publish);
    await user.click(within(await screen.findByRole('alertdialog', { name: 'Publish this auction?' })).getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(adminService.updateAuction).toHaveBeenCalledWith(101, '2026-12-09 10:00:00.000000', { listed: true }));
    expect(await screen.findByText('Auction #101 is now listed.')).toBeTruthy();
    expect(adminService.auction).toHaveBeenCalledTimes(2); // refreshed after saving
  });

  test('image and notice links: add with a check, change an existing link', async () => {
    const user = userEvent.setup();
    asAdmin();
    allowWrites();
    adminService.addMedia.mockResolvedValue({ data: auctionRecordData() });
    adminService.updateMedia.mockResolvedValue({ data: { record: auctionRecordData() } });
    at('/admin/auctions/101');
    expect(await screen.findByText('/uploads/a.jpg')).toBeTruthy();
    const images = screen.getByText('Image links').closest('section') ?? document.body;
    await user.click(within(images).getByRole('button', { name: 'Add link' }));
    const input = await screen.findByLabelText(/New image link/);
    await user.type(input, 'not a link');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText(/Use a \/uploads\/… path/)).toBeTruthy();
    await user.clear(input);
    await user.type(input, '/uploads/gallery-2.webp');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Add link' }));
    await waitFor(() => expect(adminService.addMedia).toHaveBeenCalledWith(101, 'images', '/uploads/gallery-2.webp'));

    await user.click(await screen.findByRole('button', { name: 'Change link /uploads/n.pdf' }));
    const to = await screen.findByLabelText(/Change to/);
    await user.clear(to);
    await user.type(to, '/uploads/n2.pdf');
    await user.click(screen.getByRole('button', { name: 'Change' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/also the auction’s main link/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Change link' }));
    await waitFor(() => expect(adminService.updateMedia).toHaveBeenCalledWith(101, 'notices', '/uploads/n.pdf', '/uploads/n2.pdf'));
  });
});

describe('blogs', () => {
  test('new post: required fields, warning that it goes live, then saved', async () => {
    const user = userEvent.setup();
    asAdmin();
    allowWrites();
    adminService.createBlog.mockResolvedValue({ data: blogRecordData({ id: 9 }) });
    at('/admin/blogs/new');
    await user.click(await screen.findByRole('button', { name: 'Publish post' }));
    expect(await screen.findByText('2 fields need attention.')).toBeTruthy();
    await user.type(screen.getByLabelText(/^Title/), 'How bank auctions work');
    await user.type(screen.getByLabelText(/^Content/), 'Banks sell secured property by public auction.');
    await user.click(screen.getByLabelText('Featured post'));
    await user.click(screen.getByRole('button', { name: 'Publish post' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Publish this post?' });
    expect(within(dialog).getByText(/no draft setting/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Publish post' }));
    await waitFor(() => expect(loc().pathname).toBe('/admin/blogs'));
    expect(adminService.createBlog).toHaveBeenCalledWith({ title: 'How bank auctions work', content: 'Banks sell secured property by public auction.', isFeatured: true });
  });

  test('edit post: loads the stored post and sends the changes with its version; list rows link to it, Delete disabled', async () => {
    const user = userEvent.setup();
    asAdmin();
    allowWrites();
    adminService.blogs.mockResolvedValue(page([{ id: 5, title: 'How bank auctions work', author: 'Team', category: 'Guides', featured: false, createdAt: '2026-12-20T09:00:00+05:30' }], 1, { featured: 0 }));
    adminService.updateBlog.mockResolvedValue({ data: { record: blogRecordData(), changed: ['category'] } });
    at('/admin/blogs');
    const edit = await screen.findByRole('link', { name: 'Edit How bank auctions work' });
    expect(screen.getByRole('button', { name: 'Delete' }).disabled).toBe(true);
    await user.click(edit);
    const category = await screen.findByLabelText(/^Category/);
    expect(category.value).toBe('Guides');
    await user.clear(category);
    await user.type(category, 'Buying guides');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(adminService.updateBlog).toHaveBeenCalledWith(5, 'a'.repeat(64), { category: 'Buying guides' }));
  });
});
