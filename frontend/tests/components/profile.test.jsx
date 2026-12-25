// Profile: read-only by default (account changes are off until approved). With editing enabled (dormant code):
// mobile number is optional; omitted phone is not sent (the server keeps the stored number).
import { test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const h = vi.hoisted(() => ({ profile: vi.fn(), updateProfile: vi.fn(), setUser: vi.fn() }));
vi.mock('@/services/authService', () => ({ meService: { profile: h.profile, updateProfile: h.updateProfile } }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ setUser: h.setUser }) }));
const { default: Profile } = await import('@/pages/dashboard/Profile');

const user = (phone) => ({ data: { id: 3, fullName: 'New User', email: 'new@example.com', phone, memberSince: null } });
beforeEach(() => { h.profile.mockReset(); h.updateProfile.mockReset(); h.setUser.mockReset(); });

test('no stored phone: name-only update sends no phone key', async () => {
  const u = userEvent.setup();
  h.profile.mockResolvedValue(user(null));
  h.updateProfile.mockResolvedValue({ data: { fullName: 'New Person', phone: null } });
  render(<Profile editable />);
  const name = await screen.findByLabelText(/full name/i);
  await waitFor(() => expect(name.value).toBe('New User'));
  expect(screen.getByLabelText(/mobile number/i).required).toBe(false);
  await u.clear(name); await u.type(name, 'New Person');
  await u.click(screen.getByRole('button', { name: /save changes/i }));
  await waitFor(() => expect(h.updateProfile).toHaveBeenCalledWith({ fullName: 'New Person' }));
  expect(await screen.findByText('Profile updated')).toBeTruthy();
});

test('stored phone: changing the name sends the unchanged phone; clearing it is refused with an explanation', async () => {
  const u = userEvent.setup();
  h.profile.mockResolvedValue(user('+919876543210'));
  h.updateProfile.mockResolvedValue({ data: { fullName: 'New Person', phone: '+919876543210' } });
  render(<Profile editable />);
  const phone = await screen.findByLabelText(/mobile number/i);
  await waitFor(() => expect(phone.value).toBe('9876543210'));
  await u.clear(phone);
  await u.click(screen.getByRole('button', { name: /save changes/i }));
  expect(await screen.findByText(/to remove your mobile number, contact us/i)).toBeTruthy();
  expect(h.updateProfile).not.toHaveBeenCalled();

  await u.type(phone, '9876543210');
  const name = screen.getByLabelText(/full name/i);
  await u.clear(name); await u.type(name, 'New Person');
  await u.click(screen.getByRole('button', { name: /save changes/i }));
  await waitFor(() => expect(h.updateProfile).toHaveBeenCalledWith({ fullName: 'New Person', phone: '9876543210' }));
});

test('409 PHONE_IN_USE is shown on the phone field', async () => {
  const u = userEvent.setup();
  h.profile.mockResolvedValue(user(null));
  h.updateProfile.mockRejectedValue(Object.assign(new Error('This mobile number is already linked to another account.'), { status: 409, code: 'PHONE_IN_USE' }));
  render(<Profile editable />);
  await u.type(await screen.findByLabelText(/mobile number/i), '9123456789');
  await u.click(screen.getByRole('button', { name: /save changes/i }));
  expect(await screen.findByText('This mobile number is already linked to another account.')).toBeTruthy();
});

test('default: profile is shown read-only, with no save button and nothing sent (account changes off)', async () => {
  h.profile.mockResolvedValue(user('+919876543210'));
  render(<Profile />);
  const name = await screen.findByLabelText(/full name/i);
  await waitFor(() => expect(name.value).toBe('New User'));
  expect(name.matches(':disabled')).toBe(true);
  expect(screen.getByLabelText(/mobile number/i).matches(':disabled')).toBe(true);
  expect(screen.getByText("Profile editing isn't available yet")).toBeTruthy();
  expect(screen.queryByRole('button', { name: /save changes/i })).toBeNull();
  expect(h.updateProfile).not.toHaveBeenCalled();
});
