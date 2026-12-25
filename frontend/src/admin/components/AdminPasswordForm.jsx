import { useState } from 'react';
import { Button, FormAlert, PasswordInput } from '@/components/ui';
import { useForm } from '@/hooks/useForm';
import { fieldErrorsFrom } from '@/utils/apiErrors';
import { validateConfirmPassword } from '@/utils/authValidation';
import { adminAuthService } from '../services/adminService';

export const ADMIN_PASSWORD_MIN = 12;
const FIELDS = ['currentPassword', 'password', 'confirmPassword'];

/** Same rules as the server's admin policy (backend adminAuth.schemas.js); the server stays the authority. */
export function validateAdminPassword(p) {
  if (!p) return 'Create a password.';
  if (p.length < ADMIN_PASSWORD_MIN) return `Admin passwords must be at least ${ADMIN_PASSWORD_MIN} characters.`;
  if (new TextEncoder().encode(p).length > 72) return 'Password is too long (maximum 72 bytes).';
  if (!/\p{L}/u.test(p)) return 'Password must contain a letter.';
  if (!/\d/.test(p)) return 'Password must contain a number.';
  return null;
}

/**
 * Change the admin's own password (POST /api/admin/auth/change-password; current password required).
 * The server ends every other session and sets a fresh cookie for this one.
 */
export default function AdminPasswordForm({ onDone, submitLabel = 'Change password' }) {
  const [error, setError] = useState(null);
  const form = useForm({
    initialValues: { currentPassword: '', password: '', confirmPassword: '' },
    validate: (v) => {
      const e = {};
      if (!v.currentPassword) e.currentPassword = 'Enter your current password.';
      const p = validateAdminPassword(v.password);
      if (p) e.password = p;
      else if (v.password === v.currentPassword) e.password = 'Choose a password different from the current one.';
      const c = validateConfirmPassword(v.confirmPassword, v.password);
      if (c) e.confirmPassword = c;
      return e;
    },
    onSubmit: async (v) => {
      setError(null);
      try {
        const res = await adminAuthService.changePassword(v);
        form.reset?.();
        await onDone?.(res?.data);
      } catch (err) {
        const fields = fieldErrorsFrom(err, FIELDS);
        if (Object.keys(fields).length) form.setServerErrors(fields);
        else if (err.status === 401 && err.code === 'ADMIN_INVALID_CREDENTIALS') setError('Your current password is incorrect.');
        else if (err.status === 401) setError('Your session has ended. Please sign in again.');
        else if (err.status === 429) setError('Too many attempts. Please wait a few minutes.');
        else setError(err.message || "Your password couldn't be changed.");
      }
    },
  });
  return (
    <>
      {error && <FormAlert className="mb-4">{error}</FormAlert>}
      <form onSubmit={form.handleSubmit} noValidate className="space-y-4">
        <PasswordInput label="Current password" autoComplete="current-password" required {...form.field('currentPassword')} />
        <PasswordInput label="New password" autoComplete="new-password" required hint={`At least ${ADMIN_PASSWORD_MIN} characters, with a letter and a number.`} {...form.field('password')} />
        <PasswordInput label="Confirm new password" autoComplete="new-password" required {...form.field('confirmPassword')} />
        <Button type="submit" loading={form.submitting} className="w-full">{submitLabel}</Button>
      </form>
    </>
  );
}
