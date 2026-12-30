// Client-side validation for account forms. The server re-validates everything;
// these rules mirror backend/src/auth/auth.schemas.js so users get instant feedback.
// Registration is email-free and has exactly four fields: fullName, email, password, confirmPassword.

/** New passwords (decision 25 Dec 2026). Sign-in still accepts existing, shorter passwords. */
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX_BYTES = 72; // bcrypt ignores anything beyond 72 bytes

const NAME_RE = /^[\p{L}][\p{L}\p{M} .'-]*$/u;
// Practical email check (the server makes the final decision).
const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

const byteLength = (s) => new TextEncoder().encode(s).length;

/** Trims and collapses inner whitespace. */
export const normalizeName = (v) => String(v ?? '').trim().replace(/\s+/g, ' ');
export const normalizeEmail = (v) => String(v ?? '').trim().toLowerCase();

/**
 * Used by the profile page (mobile number is optional at registration and not collected there).
 * Accepts "98765 43210", "+91 98765-43210", "09876543210", "919876543210".
 * Returns the 10-digit Indian mobile number, or null if it isn't one.
 */
export function normalizeIndianMobile(v) {
  let d = String(v ?? '').replace(/[\s()-]/g, '');
  if (d.startsWith('+91')) d = d.slice(3);
  else if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}

export function validateFullName(v) {
  const name = normalizeName(v);
  if (!name) return 'Enter your full name.';
  if (name.length < 2) return 'Name must be at least 2 characters.';
  if (name.length > 100) return 'Name must be 100 characters or fewer.';
  if (!NAME_RE.test(name)) return "Use letters, spaces, dots, apostrophes or hyphens only.";
  return '';
}

export function validateEmail(v) {
  const email = normalizeEmail(v);
  if (!email) return 'Enter your email address.';
  if (email.length > 254 || !EMAIL_RE.test(email)) return 'Enter a valid email address, like name@example.com.';
  return '';
}

export function validateMobile(v) {
  if (!String(v ?? '').trim()) return 'Enter your mobile number.';
  if (!normalizeIndianMobile(v)) return 'Enter a valid 10-digit Indian mobile number.';
  return '';
}

/** Individual password rules, in display order. `ok` drives the checklist under the field. */
export function passwordChecks(password, { email = '', fullName = '' } = {}) {
  const p = String(password ?? '');
  const lower = p.toLowerCase();
  const localPart = normalizeEmail(email).split('@')[0];
  const name = normalizeName(fullName).toLowerCase();
  return [
    { id: 'length', label: `At least ${PASSWORD_MIN} characters`, ok: p.length >= PASSWORD_MIN },
    { id: 'letter', label: 'Contains a letter', ok: /\p{L}/u.test(p) },
    { id: 'number', label: 'Contains a number', ok: /\d/.test(p) },
    {
      id: 'personal',
      label: "Doesn't contain your name or email",
      ok: p.length > 0
        && !(localPart.length >= 3 && lower.includes(localPart))
        && !(name.length >= 3 && name.split(' ').some((part) => part.length >= 3 && lower.includes(part))),
    },
  ];
}

export function validatePassword(password, context) {
  const p = String(password ?? '');
  if (!p) return 'Create a password.';
  if (byteLength(p) > PASSWORD_MAX_BYTES) return `Password is too long (maximum ${PASSWORD_MAX_BYTES} bytes).`;
  const failed = passwordChecks(p, context).find((c) => !c.ok);
  return failed ? `Password must meet every requirement: ${failed.label.toLowerCase()}.` : '';
}

export function validateConfirmPassword(confirm, password) {
  if (!confirm) return 'Re-enter your password.';
  return confirm === password ? '' : "Passwords don't match.";
}

/**
 * Strength from 0 (empty) to 4 (strong). Guidance only; the policy above is what's enforced.
 */
export function passwordStrength(password, context) {
  const p = String(password ?? '');
  if (!p) return { score: 0, label: '' };
  const checksPassed = passwordChecks(p, context).every((c) => c.ok);
  let score = 1;
  if (checksPassed) score = 2;
  if (checksPassed && p.length >= 16) score += 1; // the minimum is 12, so extra length is what earns credit
  if (checksPassed && /[^\p{L}\d]/u.test(p) && /\p{Lu}/u.test(p) && /\p{Ll}/u.test(p)) score += 1;
  if (/^(.)\1+$/.test(p) || /^(?:0123|1234|abcd|qwer|pass)/i.test(p)) score = Math.min(score, 1);
  return { score, label: ['', 'Weak', 'Fair', 'Good', 'Strong'][score] };
}

/** The registration form's fields, in display order. The backend rejects any other key. */
export const REGISTER_FIELDS = ['fullName', 'email', 'password', 'confirmPassword'];

/** Validates the whole registration form. Returns { fieldName: message } for invalid fields only. */
export function validateRegistration(values) {
  const errors = {
    fullName: validateFullName(values.fullName),
    email: validateEmail(values.email),
    password: validatePassword(values.password, values),
    confirmPassword: validateConfirmPassword(values.confirmPassword, values.password),
  };
  return Object.fromEntries(Object.entries(errors).filter(([, msg]) => msg));
}

/** The request body sent to POST /api/auth/register: exactly these four keys. */
export const toRegisterPayload = (v, captcha = {}) => ({
  fullName: normalizeName(v.fullName),
  email: normalizeEmail(v.email),
  password: v.password,
  confirmPassword: v.confirmPassword,
  ...captcha,
});
