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

const NAME_RE = /^[\p{L}][\p{L}\p{M} .'-]*$/u;
export const adminNameField = text('Enter your full name.')
  .transform((s) => s.trim().replace(/\s+/g, ' '))
  .pipe(z.string()
    .min(2, { error: 'Name must be at least 2 characters.' })
    .max(100, { error: 'Name must be 100 characters or fewer.' })
    .regex(NAME_RE, { error: 'Use letters, spaces, dots, apostrophes or hyphens only.' }));

/** First SUPER_ADMIN: exactly these four fields. The role is never accepted from the browser (any other field → 400). */
export const adminSetupSchema = strict({
  fullName: adminNameField,
  email: adminEmailField,
  password: adminPasswordField,
  confirmPassword: text('Re-enter your password.'),
})
  .superRefine((v, ctx) => {
    if (v.confirmPassword !== v.password) ctx.addIssue({ code: 'custom', path: ['confirmPassword'], message: "Passwords don't match." });
    const lower = v.password.toLowerCase();
    const parts = [v.email.split('@')[0], ...v.fullName.toLowerCase().split(' ')].filter((p) => p.length >= 3);
    if (parts.some((p) => lower.includes(p))) ctx.addIssue({ code: 'custom', path: ['password'], message: "Password can't contain your name or email." });
  })
  .transform(({ confirmPassword: _c, ...rest }) => rest);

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

// ---- Admin account management (SUPER_ADMIN only; adminManagement.service.js) ----------------
/** Only ADMIN or VIEWER: SUPER_ADMIN is rejected here (400) before the service would refuse it (403). No password field. */
const managedRole = z.enum(['ADMIN', 'VIEWER'], { error: 'Choose ADMIN or VIEWER.' });
export const adminIdParam = strict({ id: z.string().regex(/^[1-9]\d{0,17}$/, { error: 'Invalid admin id.' }) });
export const adminCreateSchema = strict({
  fullName: adminNameField,
  email: adminEmailField,
  role: managedRole,
  /** Default false: new accounts start DISABLED and are activated deliberately (migration 002). */
  activate: z.boolean({ error: 'Must be true or false.' }).optional().default(false),
});
export const adminRoleSchema = strict({ role: managedRole });
export const adminStatusSchema = strict({
  status: z.enum(['ACTIVE', 'DISABLED'], { error: 'Choose ACTIVE or DISABLED.' }),
  reason: z.enum(['offboarded', 'security', 'inactive', 'other'], { error: 'Choose a reason.' }).optional(),
}).transform((v) => ({ status: v.status, reason: v.status === 'DISABLED' ? (v.reason ?? 'other') : null }));
