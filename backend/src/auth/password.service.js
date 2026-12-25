import bcrypt from 'bcryptjs';

/**
 * Spring Security's BCryptPasswordEncoder format, as verified in the shared `users` table
 * (all 16 existing hashes: `$2a$10$…` or `$2a$12$…`, 60 characters).
 * Spring accepts this pattern: \A\$2(a|y|b)?\$(\d\d)\$[./0-9A-Za-z]{53}
 */
export const SPRING_BCRYPT_RE = /^\$2[aby]?\$\d{2}\$[./0-9A-Za-z]{53}$/;
export const PASSWORD_MAX_BYTES = 72;

/**
 * Hash a password for the shared `users` table.
 *
 * bcryptjs v3 writes the `$2b$` prefix. `$2a$` and `$2b$` run the same algorithm and give the same
 * hash for every password up to 255 bytes (they differ only in a length wrap-around bug past that),
 * and we never accept more than 72 bytes. We store `$2a$` so the value looks exactly like the hashes
 * the other application writes and reads.
 */
export async function hashPassword(plain, cost = 12) {
  if (Buffer.byteLength(plain, 'utf8') > PASSWORD_MAX_BYTES) throw new Error('Password exceeds 72 bytes');
  const hash = await bcrypt.hash(plain, cost);
  const spring = hash.replace(/^\$2[by]\$/, '$2a$');
  if (!SPRING_BCRYPT_RE.test(spring) || !spring.startsWith('$2a$')) throw new Error('Unexpected bcrypt output format');
  return spring;
}

/** Verify a password against a `$2a$`/`$2b$`/`$2y$` hash. Returns false (never throws) on malformed hashes. */
export async function verifyPassword(plain, hash) {
  if (typeof hash !== 'string' || !SPRING_BCRYPT_RE.test(hash)) return false;
  try {
    return await bcrypt.compare(plain, hash);
  } catch {
    return false;
  }
}
