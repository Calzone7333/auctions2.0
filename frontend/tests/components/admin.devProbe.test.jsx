// The real probeDevPreview (adminService.js) with only the HTTP client mocked: it must do nothing in a production
// build (import.meta.env.DEV === false), and switch the panel's reads to /api/admin/dev only when the server confirms.
import { test, expect, vi, beforeEach, afterEach } from 'vitest';

const get = vi.fn();
vi.mock('@/services/api', () => ({ api: { get: (...a) => get(...a), post: vi.fn() } }));
vi.mock('@/services/authService', () => ({ csrfHeaders: async () => ({}) }));

const { probeDevPreview, adminService } = await import('@/admin/services/adminService');
const SESSION = { data: { admin: { id: null, fullName: 'Development preview', role: 'VIEWER' }, permissions: ['admin:read'], features: { devPreview: true } } };

beforeEach(() => { get.mockReset(); get.mockResolvedValue({ data: {} }); });
afterEach(() => vi.unstubAllEnvs());

test('production build: no request is made and reads stay on /admin', async () => {
  vi.stubEnv('DEV', false);
  get.mockResolvedValue(SESSION);
  expect(await probeDevPreview()).toBeNull();
  expect(get).not.toHaveBeenCalled();
  await adminService.dashboard();
  expect(get).toHaveBeenLastCalledWith('/admin/dashboard', expect.anything());
});

test('development build + server preview on: reads go to /admin/dev', async () => {
  vi.stubEnv('DEV', true);
  get.mockResolvedValueOnce(SESSION);
  expect(await probeDevPreview()).toEqual(SESSION);
  expect(get).toHaveBeenCalledWith('/admin/dev/session');
  await adminService.payments({ status: 'created' });
  expect(get).toHaveBeenLastCalledWith('/admin/dev/payments', { params: { status: 'created' } });
});

test('development build + preview off (401) or a non-preview answer: back to /admin', async () => {
  vi.stubEnv('DEV', true);
  get.mockRejectedValueOnce(Object.assign(new Error('x'), { status: 401, code: 'ADMIN_SESSION_REQUIRED' }));
  expect(await probeDevPreview()).toBeNull();
  await adminService.dashboard();
  expect(get).toHaveBeenLastCalledWith('/admin/dashboard', expect.anything());

  get.mockResolvedValueOnce({ data: { features: { devPreview: 'yes' } } });
  expect(await probeDevPreview()).toBeNull();
  await adminService.dashboard();
  expect(get).toHaveBeenLastCalledWith('/admin/dashboard', expect.anything());
});
