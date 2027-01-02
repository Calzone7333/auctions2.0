// Admin photo/notice file uploads (MediaUpload): who sees a working button, the browser-side checks, and that the
// uploaded link lands in the form or the media list. Every API is mocked; nothing reaches a server or a database.
import { test, expect, beforeEach, describe } from 'vitest';
import { screen, within, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as fx from './admin.fixtures.jsx';

vi.mock('@/services/authService', async () => (await import('./admin.fixtures.jsx')).authServiceModule);
vi.mock('@/services/auctionService', async () => (await import('./admin.fixtures.jsx')).auctionServiceModule);
vi.mock('@/admin/services/adminService', async () => (await import('./admin.fixtures.jsx')).adminServiceModule);

const { err, adminSession, adminSignedIn, allowWrites, allowUploads, auctionDetail, auctionRecordData, ADMIN } = fx;
const { adminService } = fx.adminServiceModule;
const { AuthProvider } = await import('@/context/AuthContext');
const { ToastProvider } = await import('@/components/ui/Toast');
const { default: AppRoutes } = await import('@/routes/AppRoutes');
const { checkUploadFile } = await import('@/admin/components/MediaUpload');

const at = fx.makeRender({ AuthProvider, ToastProvider, AppRoutes });
const asAdmin = (role = 'ADMIN') => { adminSignedIn({ ...ADMIN, role }); adminSession(); };
const file = (name, type, size = 1000) => new File([new Uint8Array(size)], name, { type });
const choose = (kind, f) => fireEvent.change(screen.getByTestId(`upload-input-${kind}`), { target: { files: [f] } });

beforeEach(() => {
  fx.resetAdminMocks();
  adminService.auction.mockResolvedValue({ data: auctionDetail() });
  // jsdom can't make object URLs for test files; the preview only needs some URL.
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
});

describe('browser-side checks (the server checks the real contents again)', () => {
  test('types and sizes per kind', () => {
    expect(checkUploadFile('images', file('a.jpg', 'image/jpeg'))).toEqual({ type: 'image/jpeg' });
    expect(checkUploadFile('images', file('a.avif', ''))).toEqual({ type: 'image/avif' });
    expect(checkUploadFile('notices', file('n.pdf', 'application/pdf'))).toEqual({ type: 'application/pdf' });
    expect(checkUploadFile('images', file('n.pdf', 'application/pdf')).error).toMatch(/JPEG, PNG, WebP, AVIF, GIF/);
    expect(checkUploadFile('notices', file('a.gif', 'image/gif')).error).toMatch(/PDF, JPEG, PNG, WebP/);
    expect(checkUploadFile('images', file('x.svg', 'image/svg+xml')).error).toBeTruthy();
    expect(checkUploadFile('images', file('a.jpg', 'image/jpeg', 0)).error).toMatch(/empty/);
    expect(checkUploadFile('images', file('a.jpg', 'image/jpeg', 5 * 1024 * 1024 + 1)).error).toMatch(/at most 5 MB/);
    expect(checkUploadFile('notices', file('n.pdf', 'application/pdf', 15 * 1024 * 1024 + 1)).error).toMatch(/at most 15 MB/);
  });
});

describe('new auction form', () => {
  test('uploads off on the server: buttons disabled with the reason; the link fields still work', async () => {
    asAdmin();
    allowWrites();
    at('/admin/auctions/new');
    const btn = await screen.findByRole('button', { name: 'Upload photo file' });
    expect(btn.disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Upload sale notice file' }).disabled).toBe(true);
    expect(screen.getAllByText(/ADMIN_UPLOADS_DIR/).length).toBeGreaterThan(0);
    expect(screen.getByLabelText(/^Main image link/).disabled).toBeFalsy();
  });

  test('VIEWER: disabled, no upload is ever sent', async () => {
    asAdmin('VIEWER');
    allowWrites();
    allowUploads();
    at('/admin/auctions/new');
    expect((await screen.findByRole('button', { name: 'Upload photo file' })).disabled).toBe(true);
    choose('images', file('a.jpg', 'image/jpeg'));
    expect(adminService.uploadMedia).not.toHaveBeenCalled();
  });

  test('upload a photo and a notice: the returned links fill the fields, ready to save', async () => {
    asAdmin();
    allowWrites();
    allowUploads();
    adminService.uploadMedia.mockImplementation(async (kind, f) => ({ data: { url: kind === 'images' ? '/uploads/11111111-2222-4333-8444-555555555555.jpg' : '/uploads/66666666-7777-4888-9999-000000000000.pdf', size: f.size } }));
    at('/admin/auctions/new');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Upload photo file' }).disabled).toBe(false));
    choose('images', file('front.jpg', 'image/jpeg'));
    await waitFor(() => expect(screen.getByLabelText(/^Main image link/).value).toBe('/uploads/11111111-2222-4333-8444-555555555555.jpg'));
    expect(adminService.uploadMedia).toHaveBeenCalledWith('images', expect.any(File), expect.objectContaining({ type: 'image/jpeg' }));
    expect(screen.getByText(/Uploaded “front.jpg”/)).toBeTruthy();
    expect(screen.getByAltText('Preview of the uploaded photo')).toBeTruthy();
    choose('notices', file('notice.pdf', 'application/pdf'));
    await waitFor(() => expect(screen.getByLabelText(/^Sale notice link/).value).toBe('/uploads/66666666-7777-4888-9999-000000000000.pdf'));
    expect(screen.queryByAltText('Preview of the uploaded sale notice')).toBeNull();
  });

  test('wrong type is refused in the browser; a server refusal is shown and the field is unchanged', async () => {
    asAdmin();
    allowWrites();
    allowUploads();
    adminService.uploadMedia.mockRejectedValue(err(415, 'UPLOAD_TYPE_NOT_ALLOWED', 'That file is not a JPEG, PNG, WebP, AVIF, GIF file.'));
    at('/admin/auctions/new');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Upload photo file' }).disabled).toBe(false));
    choose('images', file('doc.pdf', 'application/pdf'));
    expect(await screen.findByText(/Choose a JPEG, PNG, WebP, AVIF, GIF file for the photo/)).toBeTruthy();
    expect(adminService.uploadMedia).not.toHaveBeenCalled();
    choose('images', file('fake.jpg', 'image/jpeg'));
    expect(await screen.findByText(/That file is not a JPEG/)).toBeTruthy();
    expect(screen.getByLabelText(/^Main image link/).value).toBe('');
  });
});

describe('auction page: image and notice lists', () => {
  test('upload inside "Add link" fills the new link; saving adds it as usual', async () => {
    const user = userEvent.setup();
    asAdmin();
    allowWrites();
    allowUploads();
    adminService.addMedia.mockResolvedValue({ data: auctionRecordData() });
    adminService.uploadMedia.mockResolvedValue({ data: { url: '/uploads/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.png' } });
    at('/admin/auctions/101');
    expect(await screen.findByText('/uploads/a.jpg')).toBeTruthy();
    const images = screen.getByText('Image links').closest('section') ?? document.body;
    await user.click(within(images).getByRole('button', { name: 'Add link' }));
    await screen.findByLabelText(/New image link/);
    choose('images', file('side.png', 'image/png'));
    await waitFor(() => expect(screen.getByLabelText(/New image link/).value).toBe('/uploads/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.png'));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Add link' }));
    await waitFor(() => expect(adminService.addMedia).toHaveBeenCalledWith(101, 'images', '/uploads/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.png'));
  });
});
