// Account changes are off until approved (config/features.js): no save control, no password-change form.
import { test, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => ({ savedIds: vi.fn(), save: vi.fn(), unsave: vi.fn(), changePassword: vi.fn(), sessions: vi.fn() }));
vi.mock('@/services/authService', () => ({ meService: h, tokenStore: { set: vi.fn() } }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ isAuthenticated: true, user: { id: 1, email: 'a@example.com', fullName: 'A' }, logout: vi.fn() }) }));
const { ACCOUNT_CHANGES_ENABLED } = await import('@/config/features');
const { default: SaveButton } = await import('@/components/auction/SaveButton');
const { default: Settings } = await import('@/pages/dashboard/Settings');
const { ToastProvider } = await import('@/components/ui/Toast');

test('the switch is off in the shipped code', () => {
  expect(ACCOUNT_CHANGES_ENABLED).toBe(false);
});

test('SaveButton renders nothing and loads nothing, on cards and on the details page', () => {
  const { container } = render(<MemoryRouter><SaveButton auctionId={42} /><SaveButton auctionId={42} variant="button" /></MemoryRouter>);
  expect(container.innerHTML).toBe('');
  expect(h.savedIds).not.toHaveBeenCalled();
  expect(h.save).not.toHaveBeenCalled();
});

test('Settings shows a notice instead of the change-password form; signed-in devices stay available', async () => {
  h.sessions.mockResolvedValue({ data: [] });
  render(<MemoryRouter><ToastProvider><Settings /></ToastProvider></MemoryRouter>);
  expect(screen.getByText("Changing your password isn't available yet")).toBeTruthy();
  expect(screen.queryByLabelText(/current password/i)).toBeNull();
  expect(screen.queryByRole('button', { name: /change password/i })).toBeNull();
  expect(await screen.findByText('No other active sign-ins')).toBeTruthy();
  expect(h.changePassword).not.toHaveBeenCalled();
});
