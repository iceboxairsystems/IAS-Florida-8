/**
 * Twilio webhook signatures (X-Twilio-Signature), per Twilio's spec:
 *   base64( HMAC-SHA1( authToken, fullUrl + concat(sorted(paramName + paramValue)) ) )
 * where fullUrl is the exact public URL Twilio requested (scheme, host, path,
 * query) and params are the POST form fields. Repeated fields contribute each
 * value (sorted, de-duplicated) like Twilio's own helper library.
 */
import { createHmac } from 'node:crypto';
import { safeEqual } from '../../lib/crypto';

export type FormParams = Record<string, string | string[]>;

export function computeTwilioSignature(authToken: string, url: string, params: FormParams): string {
  let data = url;
  for (const name of Object.keys(params).sort()) {
    const value = params[name]!;
    const values = Array.isArray(value) ? [...new Set(value)].sort() : [value];
    for (const v of values) data += name + v;
  }
  return createHmac('sha1', authToken).update(Buffer.from(data, 'utf8')).digest('base64');
}

/** Same URL with the default port added or removed (Twilio may sign either form). */
function portVariant(url: string): string | null {
  try {
    const u = new URL(url);
    const defaultPort = u.protocol === 'https:' ? '443' : u.protocol === 'http:' ? '80' : null;
    if (!defaultPort) return null;
    if (u.port) {
      if (u.port !== defaultPort) return null;
      return url.replace(`${u.hostname}:${u.port}`, u.hostname);
    }
    return url.replace(u.host, `${u.hostname}:${defaultPort}`);
  } catch {
    return null;
  }
}

export function validateTwilioSignature(
  authToken: string,
  signature: string | undefined,
  url: string,
  params: FormParams,
): boolean {
  if (!signature || !authToken) return false;
  if (safeEqual(computeTwilioSignature(authToken, url, params), signature)) return true;
  const variant = portVariant(url);
  return variant !== null && safeEqual(computeTwilioSignature(authToken, variant, params), signature);
}

/** Parses an application/x-www-form-urlencoded body, keeping repeated fields as arrays. */
export function parseForm(body: string): FormParams {
  const out: FormParams = {};
  for (const [name, value] of new URLSearchParams(body)) {
    const existing = out[name];
    if (existing === undefined) out[name] = value;
    else out[name] = Array.isArray(existing) ? [...existing, value] : [existing, value];
  }
  return out;
}
