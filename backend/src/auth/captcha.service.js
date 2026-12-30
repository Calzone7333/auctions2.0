import { randomInt, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { CAPTCHA } from './auth.config.js';

const renderSvg = createRequire(import.meta.url)('svg-captcha');

/**
 * Picture captcha for sign-in and registration, with the same rules as the other application's CaptchaService
 * (verified 28 Dec 2026): 6 characters from an alphabet without look-alikes (no O, 0, 1, I, l), valid for 5 minutes,
 * usable once (removed on the first check, right or wrong), compared without regard to case.
 *
 * Differences that are not user-visible: the answer is chosen with crypto.randomInt, and the picture is an SVG whose
 * letters are drawn as outlines (no <text>, so the answer is not in the markup). Entries are held in memory, like the
 * other application; this is correct for the single PM2 process this backend runs as.
 */
const randomAnswer = () => {
  let answer = '';
  for (let i = 0; i < CAPTCHA.length; i += 1) answer += CAPTCHA.charset[randomInt(CAPTCHA.charset.length)];
  return answer;
};

/** `generate` exists for tests only (to know the answer); production always uses randomAnswer. */
export function createCaptchaService({ now = () => Date.now(), maxEntries = 20_000, generate = randomAnswer } = {}) {
  const store = new Map(); // id → { answer, expiresAt }

  const prune = () => {
    const t = now();
    for (const [id, e] of store) if (e.expiresAt <= t) store.delete(id);
    // Still full (a flood of requests): drop the oldest. Insertion order = age.
    while (store.size >= maxEntries) store.delete(store.keys().next().value);
  };

  return {
    /** → { id, image } where image is a data: URL the browser can show in <img>. */
    create() {
      if (store.size >= maxEntries) prune();
      const answer = generate();
      const id = randomUUID();
      store.set(id, { answer, expiresAt: now() + CAPTCHA.ttlMs });
      const svg = renderSvg(answer, { width: 160, height: 50, fontSize: 52, noise: 4, color: true, background: '#ffffff' });
      return { id, image: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`, expiresInSeconds: CAPTCHA.ttlMs / 1000 };
    },

    /** One use: the entry is removed whatever the outcome. */
    verify(id, answer) {
      if (typeof id !== 'string' || typeof answer !== 'string' || !id.trim() || !answer.trim()) return false;
      const entry = store.get(id);
      if (!entry) return false;
      store.delete(id);
      if (now() > entry.expiresAt) return false;
      return answer.trim().toLowerCase() === entry.answer.toLowerCase();
    },

    get size() { return store.size; },
    /** Periodic cleanup, like the other application's 15-minute sweep. */
    prune,
  };
}
