// Signed session cookie for the UI login page.
// Cookie value = base64url(JSON {u, exp}) + "." + HMAC-SHA256. The signing key is derived from the login
// credentials, so changing APP_PASSWORD (or API_TOKEN) logs everyone out.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'revidim_session';
export const SESSION_HOURS = 12;

function secret() {
  return createHmac('sha256', 'revidim/session/v1')
    .update([process.env.SESSION_SECRET ?? '', process.env.APP_USER ?? '', process.env.APP_PASSWORD ?? '', process.env.API_TOKEN ?? ''].join('\n'))
    .digest();
}
const sign = (payload: string) => createHmac('sha256', secret()).update(payload).digest('base64url');

export function createSession(user: string): string {
  const payload = Buffer.from(JSON.stringify({ u: user, exp: Date.now() + SESSION_HOURS * 3600_000 })).toString('base64url');
  return payload + '.' + sign(payload);
}

/** Returns the user name for a valid, unexpired session cookie, else null. */
export function readSession(value: string | undefined): string | null {
  if (!value) return null;
  const [payload, sig] = value.split('.');
  if (!payload || !sig) return null;
  const a = Buffer.from(sig), b = Buffer.from(sign(payload));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const { u, exp } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return typeof u === 'string' && typeof exp === 'number' && exp > Date.now() ? u : null;
  } catch { return null; }
}

/** Constant-time check of the configured UI credentials. */
export function checkCredentials(user: string, password: string): boolean {
  const eq = (x: string, y: string) => { const a = Buffer.from(x), b = Buffer.from(y); return a.length === b.length && timingSafeEqual(a, b); };
  const okUser = eq(user, process.env.APP_USER ?? '');
  const okPass = eq(password, process.env.APP_PASSWORD ?? '');
  return !!process.env.APP_PASSWORD && okUser && okPass;
}
