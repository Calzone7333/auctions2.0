import { z } from 'zod';
import { COMMON_PASSWORDS } from '../auth/commonPasswords.js';
import { PASSWORD_MAX_BYTES } from '../auth/password.service.js';

const strict = (shape) => z.strictObject(shape, {
  error: (iss) => (iss.code === 'unrecognized_keys' ? `Unexpected field(s): ${iss.keys.join(', ')}.` : undefined),
});
const text = (missing) => z.string({ error: (iss) => (iss.input === undefined || iss.input === null ? missing : 'Must be text.') });
const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

export const adminEmailField = text('Enter your email address.')
  .max(254, { error: 'Enter a valid email address.' })
  .transform((s) => s.trim().toLowerCase())
  .pipe(z.string().regex(EMAIL_RE, { error: 'Enter a valid email address.' }));

/**
 * Admin password policy: stricter than the public site (admins see more). 12+ characters, a letter, a number,
 * not a common password, ≤ 72 bytes (bcrypt limit).
 */
export const adminPasswordField = text('Create a password.')
  .min(12, { error: 'Admin passwords must be at least 12 characters.' })
  .refine((p) => Buffer.byteLength(p, 'utf8') <= PASSWORD_MAX_BYTES, { error: `Password is too long (maximum ${PASSWORD_MAX_BYTES} bytes).` })
  .refine((p) => /\p{L}/u.test(p), { error: 'Password must contain a letter.' })
  .refine((p) => /\d/.test(p), { error: 'Password must contain a number.' })
  .refine((p) => !COMMON_PASSWORDS.has(p.toLowerCase()), { error: 'This password is too common. Choose a different one.' });

export const adminLoginSchema = strict({
  email: adminEmailField,
  // Not policy-checked here (that's for new passwords); length-capped for bcrypt.
  password: text('Enter your password.').min(1, { error: 'Enter your password.' }).max(200, { error: 'Incorrect email or password.' }),
});

export const adminChangePasswordSchema = strict({
  currentPassword: text('Enter your current password.').min(1).max(200),
  password: adminPasswordField,
  confirmPassword: text('Re-enter your password.'),
})
  .superRefine((v, ctx) => {
    if (v.confirmPassword !== v.password) ctx.addIssue({ code: 'custom', path: ['confirmPassword'], message: "Passwords don't match." });
    if (v.currentPassword === v.password) ctx.addIssue({ code: 'custom', path: ['password'], message: 'Choose a password different from the current one.' });
  })
  .transform(({ currentPassword, password }) => ({ currentPassword, password }));
