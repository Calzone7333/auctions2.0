import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { SignJWT, jwtVerify, errors as joseErrors } from 'jose';
import { ApiError } from '../utils/ApiError.js';

export const sha256 = (s) => createHash('sha256').update(String(s)).digest('hex');

/** 32 random bytes, base64url (43 characters). Used for refresh, verification and reset tokens. */
export const newOpaqueToken = () => randomBytes(32).toString('base64url');
export const OPAQUE_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/**
 * Short fingerprint of the stored password hash (auth-architecture.md §4.3). It goes into the access
 * token, so changing the password, here or in the other application, invalidates every access token.
 */
export const passwordFingerprint = (passwordHash) => sha256(passwordHash ?? '').slice(0, 16);

/** HS256 access tokens. Claims: sub, role, pv, iat, exp, jti, iss, aud. */
export function createTokenService(cfg) {
  const { secret, issuer, audience, accessTtlSec } = cfg.jwt;
  const key = new TextEncoder().encode(secret);

  return {
    accessTtlSec,

    async signAccess(user) {
      return new SignJWT({ role: user.role ?? 'USER', pv: passwordFingerprint(user.passwordHash) })
        .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
        .setSubject(String(user.id))
        .setIssuer(issuer)
        .setAudience(audience)
        .setIssuedAt()
        .setExpirationTime(`${accessTtlSec}s`)
        .setJti(randomUUID())
        .sign(key);
    },

    /** Returns the verified payload, or throws a 401 ApiError (TOKEN_EXPIRED / TOKEN_INVALID). */
    async verifyAccess(token) {
      try {
        const { payload } = await jwtVerify(token, key, { issuer, audience, algorithms: ['HS256'] });
        if (!/^\d{1,18}$/.test(String(payload.sub ?? ''))) throw new Error('bad subject');
        return payload;
      } catch (e) {
        if (e instanceof joseErrors.JWTExpired) throw ApiError.unauthorized('Your session has expired.', 'TOKEN_EXPIRED');
        throw ApiError.unauthorized('Please sign in to continue.', 'TOKEN_INVALID');
      }
    },
  };
}
