import { z } from 'zod';

/** Collapses runs of spaces/tabs and trims; keeps newlines in the message. */
const clean = (s) => s.replace(/[^\S\n]+/g, ' ').trim();
const text = (missing) => z.string({ error: missing });
// C0/C1 control characters other than tab and newline are never legitimate in a contact form.
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/;

export const CONTACT_SUBJECTS = ['general', 'listing', 'account', 'feedback', 'other'];
export const MIN_FILL_MS = 3000; // a person needs more than 3 s to fill the form
export const MAX_FORM_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * POST /api/contact body. Strict: unknown fields are rejected.
 * `website` is a honeypot (hidden from people; must stay empty). `startedAt` is the time the form was shown.
 */
export const contactSchema = z.strictObject({
  name: text('Enter your name.').transform(clean)
    .pipe(z.string().min(2, { error: 'Enter your name.' }).max(100, { error: 'Use at most 100 characters.' })
      .refine((s) => !/[<>]|https?:\/\//i.test(s) && !CONTROL.test(s), { error: 'Use letters only in your name.' })),
  email: text('Enter your email address.').transform((s) => s.trim().toLowerCase())
    .pipe(z.string().min(1, { error: 'Enter your email address.' }).max(254, { error: 'Enter a valid email address.' })
      .email({ error: 'Enter a valid email address.' })),
  phone: z.string().optional().default('').transform((s) => s.replace(/[\s()-]/g, ''))
    .pipe(z.string().refine((s) => s === '' || /^(\+?91|0)?[6-9]\d{9}$/.test(s), { error: 'Enter a 10-digit Indian mobile number, or leave it empty.' }))
    .transform((s) => (s ? `+91${s.slice(-10)}` : null)),
  subject: z.enum(CONTACT_SUBJECTS, { error: 'Choose a subject.' }),
  message: text('Enter your message.').transform((s) => s.replace(/\r\n?/g, '\n').trim())
    .pipe(z.string().min(20, { error: 'Write at least 20 characters so we can help.' }).max(3000, { error: 'Use at most 3,000 characters.' })
      .refine((s) => !CONTROL.test(s), { error: 'Your message contains characters that are not allowed.' })
      .refine((s) => (s.match(/https?:\/\//gi) ?? []).length <= 2, { error: 'Include at most 2 links.' })),
  website: z.string().max(200).optional().default(''),
  startedAt: z.number({ error: 'Reload the page and try again.' }).int().positive(),
});
