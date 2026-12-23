import { createPublicKey, verify, type JsonWebKeyInput, type KeyObject } from 'node:crypto';
import { HttpError } from '../http/errors.ts';

/*
 * Verifies the ID token that Google Identity Services hands the browser
 * ("Sign in with Google" button), using Google's published signing keys.
 * https://developers.google.com/identity/gsi/web/guides/verify-google-id-token
 */

const CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);
const CLOCK_SKEW_S = 60;

let keyCache: { keys: Map<string, KeyObject>; expires: number } | null = null;

async function signingKeys(force = false): Promise<Map<string, KeyObject>> {
  if (!force && keyCache && keyCache.expires > Date.now()) return keyCache.keys;
  const res = await fetch(CERTS_URL);
  if (!res.ok) throw new HttpError(502, "Couldn't reach Google to verify the sign-in");
  const body = (await res.json()) as { keys: (JsonWebKeyInput['key'] & { kid: string })[] };
  const keys = new Map(body.keys.map((jwk) => [jwk.kid, createPublicKey({ key: jwk, format: 'jwk' })]));
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '')?.[1] ?? 3600);
  keyCache = { keys, expires: Date.now() + maxAge * 1000 };
  return keys;
}

export interface GoogleIdentity {
  sub: string;
  email: string;
  name: string;
}

function decodePart<T>(part: string): T {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as T;
}

export async function verifyGoogleIdToken(token: string, clientId: string): Promise<GoogleIdentity> {
  const invalid = () => new HttpError(401, 'Google sign-in could not be verified. Please try again.');
  const [h, p, sig, extra] = token.split('.');
  if (!h || !p || !sig || extra !== undefined) throw invalid();

  let header: { alg?: string; kid?: string };
  let payload: {
    iss?: string;
    aud?: string;
    exp?: number;
    iat?: number;
    sub?: string;
    email?: string;
    email_verified?: boolean | string;
    name?: string;
  };
  try {
    header = decodePart(h);
    payload = decodePart(p);
  } catch {
    throw invalid();
  }
  if (header.alg !== 'RS256' || !header.kid) throw invalid();

  let key = (await signingKeys()).get(header.kid);
  if (!key) key = (await signingKeys(true)).get(header.kid); // keys rotated since we cached them
  if (!key) throw invalid();
  const ok = verify('RSA-SHA256', Buffer.from(`${h}.${p}`), key, Buffer.from(sig, 'base64url'));
  if (!ok) throw invalid();

  const now = Math.floor(Date.now() / 1000);
  if (!payload.iss || !ISSUERS.has(payload.iss)) throw invalid();
  if (payload.aud !== clientId) throw invalid();
  if (!payload.exp || payload.exp + CLOCK_SKEW_S < now) throw new HttpError(401, 'That Google sign-in has expired. Please try again.');
  if (!payload.sub || !payload.email) throw invalid();
  if (payload.email_verified !== true && payload.email_verified !== 'true') {
    throw new HttpError(401, 'Your Google email address is not verified.');
  }
  return { sub: payload.sub, email: payload.email.toLowerCase(), name: payload.name?.trim() || payload.email.split('@')[0] || 'Athlete' };
}
