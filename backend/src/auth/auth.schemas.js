import { z } from 'zod';
import { COMMON_PASSWORDS } from './commonPasswords.js';
import { PASSWORD_MAX_BYTES } from './password.service.js';

/** Minimum length for NEW passwords (decision 25 Dec 2026: 12). Sign-in still accepts existing, shorter passwords. */
export const PASSWORD_MIN = 12;

// Field names match frontend/src/utils/authValidation.js → toRegisterPayload().
// Registration takes exactly: fullName, email, password, confirmPassword, captchaId, captchaAnswer (no mobile, no terms).
const NAME_RE = /^[\p{L}][\p{L}\p{M} .'-]*$/u;
const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

const text = (missing) => z.string({ error: (iss) => (iss.input === undefined || iss.input === null ? missing : 'Must be text.') });

/** "98765 43210", "+91 98765-43210", "09876543210", "919876543210" → "9876543210"; otherwise null. */
export function normalizeIndianMobile(v) {
  let d = String(v ?? '').replace(/[\s()-]/g, '');
  if (d.startsWith('+91')) d = d.slice(3);
  else if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}

const fullNameField = text('Enter your full name.')
  .transform((s) => s.trim().replace(/\s+/g, ' '))
  .pipe(z.string()
    .min(2, { error: 'Name must be at least 2 characters.' })
    .max(100, { error: 'Name must be 100 characters or fewer.' })
    .regex(NAME_RE, { error: 'Use letters, spaces, dots, apostrophes or hyphens only.' }));
const phoneField = text('Enter your mobile number.')
  .max(20, { error: 'Enter a valid 10-digit Indian mobile number.' })
  .transform((s, ctx) => {
    const n = normalizeIndianMobile(s);
    if (!n) { ctx.addIssue({ code: 'custom', message: 'Enter a valid 10-digit Indian mobile number.' }); return z.NEVER; }
    return n;
  });

/**
 * The picture captcha on sign-in and registration (same as the other application). The answer is checked by
 * captcha.service.js, after the rest of the body is valid, so a typo elsewhere doesn't use up the captcha.
 */
const captchaFields = {
  captchaId: z.string({ error: 'Load the security picture and try again.' }).uuid({ error: 'Load the security picture and try again.' }),
  captchaAnswer: text('Enter the characters shown in the picture.')
    .transform((s) => s.trim())
    .pipe(z.string().min(1, { error: 'Enter the characters shown in the picture.' }).max(20, { error: 'Enter the characters shown in the picture.' })),
};

export const registerSchema = z
  .strictObject(
    {
      fullName: fullNameField,
      email: text('Enter your email address.')
        .max(320, { error: 'Enter a valid email address.' })
        .transform((s) => s.trim().toLowerCase())
        .pipe(z.string()
          .min(1, { error: 'Enter your email address.' })
          .max(254, { error: 'Enter a valid email address.' })
          .regex(EMAIL_RE, { error: 'Enter a valid email address.' })),
      password: text('Create a password.')
        .min(PASSWORD_MIN, { error: `Password must be at least ${PASSWORD_MIN} characters.` })
        .refine((p) => Buffer.byteLength(p, 'utf8') <= PASSWORD_MAX_BYTES, { error: `Password is too long (maximum ${PASSWORD_MAX_BYTES} bytes).` })
        .refine((p) => /\p{L}/u.test(p), { error: 'Password must contain a letter.' })
        .refine((p) => /\d/.test(p), { error: 'Password must contain a number.' })
        .refine((p) => !COMMON_PASSWORDS.has(p.toLowerCase()), { error: 'This password is too common. Choose a different one.' }),
      confirmPassword: text('Re-enter your password.'),
      ...captchaFields,
    },
    // Unknown keys (e.g. "role", "isAdmin", "phone") are rejected, never silently ignored.
    { error: (iss) => (iss.code === 'unrecognized_keys' ? `Unexpected field(s): ${iss.keys.join(', ')}.` : undefined) },
  )
  .superRefine((v, ctx) => {
    if (v.confirmPassword !== v.password) {
      ctx.addIssue({ code: 'custom', path: ['confirmPassword'], message: "Passwords don't match." });
    }
    const lower = v.password.toLowerCase();
    const local = v.email.split('@')[0];
    const nameParts = v.fullName.toLowerCase().split(' ').filter((p) => p.length >= 3);
    if ((local.length >= 3 && lower.includes(local)) || nameParts.some((p) => lower.includes(p))) {
      ctx.addIssue({ code: 'custom', path: ['password'], message: "Password can't contain your name or email." });
    }
  })
  .transform(({ confirmPassword: _c, captchaId: _i, captchaAnswer: _a, ...rest }) => rest);

// ---------------------------------------------------------------- sessions & self-service
const strict = (shape) => z.strictObject(shape, {
  error: (iss) => (iss.code === 'unrecognized_keys' ? `Unexpected field(s): ${iss.keys.join(', ')}.` : undefined),
});
const emailField = text('Enter your email address.')
  .max(320, { error: 'Enter a valid email address.' })
  .transform((s) => s.trim().toLowerCase())
  .pipe(z.string().min(1, { error: 'Enter your email address.' }).regex(EMAIL_RE, { error: 'Enter a valid email address.' }));
/** Same policy as registration (auth-architecture.md §6.1). */
const newPassword = text('Create a password.')
  .min(PASSWORD_MIN, { error: `Password must be at least ${PASSWORD_MIN} characters.` })
  .refine((p) => Buffer.byteLength(p, 'utf8') <= PASSWORD_MAX_BYTES, { error: `Password is too long (maximum ${PASSWORD_MAX_BYTES} bytes).` })
  .refine((p) => /\p{L}/u.test(p), { error: 'Password must contain a letter.' })
  .refine((p) => /\d/.test(p), { error: 'Password must contain a number.' })
  .refine((p) => !COMMON_PASSWORDS.has(p.toLowerCase()), { error: 'This password is too common. Choose a different one.' });
const matching = (v, ctx) => {
  if (v.confirmPassword !== v.password) ctx.addIssue({ code: 'custom', path: ['confirmPassword'], message: "Passwords don't match." });
};
/** Password-reset link token (32 random bytes, base64url). */
const tokenField = z.string({ error: 'A link token is required.' }).regex(/^[A-Za-z0-9_-]{43}$/, { error: 'This link is not valid.' });

export const loginSchema = strict({
  email: emailField,
  // Not policy-checked: existing accounts may predate the policy. Length-capped for bcrypt.
  password: text('Enter your password.').min(1, { error: 'Enter your password.' }).max(200, { error: 'Incorrect email or password.' }),
  rememberMe: z.boolean().optional().default(false),
  ...captchaFields,
});
/** Registration verification: the email and the 6-digit code that was sent to it. */
export const verifyEmailSchema = strict({
  email: emailField,
  code: text('Enter the 6-digit code from the email.')
    .transform((s) => s.replace(/\s+/g, ''))
    .pipe(z.string().regex(/^\d{6}$/, { error: 'Enter the 6-digit code from the email.' })),
});
/** "Send a new code": the email and a captcha, like registration. */
export const resendVerificationSchema = strict({ email: emailField, ...captchaFields })
  .transform(({ email }) => ({ email }));
export const emailOnlySchema = strict({ email: emailField });
export const tokenSchema = strict({ token: tokenField });
export const resetPasswordSchema = strict({ token: tokenField, password: newPassword, confirmPassword: text("Re-enter your password.") })
  .superRefine(matching).transform(({ token, password }) => ({ token, password }));
export const changePasswordSchema = strict({ currentPassword: text('Enter your current password.').min(1).max(200), password: newPassword, confirmPassword: text('Re-enter your password.') })
  .superRefine(matching)
  .superRefine((v, ctx) => { if (v.currentPassword === v.password) ctx.addIssue({ code: 'custom', path: ['password'], message: 'Choose a password different from the current one.' }); })
  .transform(({ currentPassword, password }) => ({ currentPassword, password }));
/**
 * PATCH /api/me/profile. fullName is required. phone is OPTIONAL: when it is omitted (or blank) the stored
 * number is left exactly as it is; when it is given it must be a valid Indian mobile number.
 * There is no way to clear a stored number through this endpoint (that would write NULL into a shared table).
 */
export const profileSchema = strict({
  fullName: fullNameField,
  phone: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), phoneField.optional()),
});
export const auctionIdParamSchema = z.strictObject({ auctionId: z.string().regex(/^\d{1,18}$/, 'must be an auction id').transform(Number) });
export const sessionIdParamSchema = z.strictObject({ id: z.string().uuid('must be a session id') });
export const pageQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(12),
});
