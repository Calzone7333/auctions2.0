// Client-side checks for the contact form. They mirror backend/src/contact/contact.schemas.js;
// the server validates again and its answer wins.

export const SUBJECTS = [
  { value: 'general', label: 'General question' },
  { value: 'listing', label: 'About a listing' },
  { value: 'account', label: 'My account' },
  { value: 'feedback', label: 'Feedback or a problem with the site' },
  { value: 'other', label: 'Something else' },
];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^(\+?91|0)?[6-9]\d{9}$/;

export function validateContact(v) {
  const e = {};
  const name = v.name.replace(/\s+/g, ' ').trim();
  if (name.length < 2) e.name = 'Enter your name.';
  else if (name.length > 100) e.name = 'Use at most 100 characters.';
  else if (/[<>]|https?:\/\//i.test(name)) e.name = 'Use letters only in your name.';

  const email = v.email.trim();
  if (!email) e.email = 'Enter your email address.';
  else if (email.length > 254 || !EMAIL_RE.test(email)) e.email = 'Enter a valid email address.';

  const phone = v.phone.replace(/[\s()-]/g, '');
  if (phone && !PHONE_RE.test(phone)) e.phone = 'Enter a 10-digit Indian mobile number, or leave it empty.';

  if (!SUBJECTS.some((s) => s.value === v.subject)) e.subject = 'Choose a subject.';

  const msg = v.message.trim();
  if (msg.length < 20) e.message = 'Write at least 20 characters so we can help.';
  else if (msg.length > 3000) e.message = 'Use at most 3,000 characters.';
  else if ((msg.match(/https?:\/\//gi) ?? []).length > 2) e.message = 'Include at most 2 links.';
  return e;
}
