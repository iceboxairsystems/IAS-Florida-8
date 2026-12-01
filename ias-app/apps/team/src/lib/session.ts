/**
 * Where the session credential lives.
 * - Web: an HttpOnly cookie set by the API. JavaScript never sees it (XSS can't steal it).
 * - iPhone/Android: the API returns a token, kept in native Preferences
 *   (app sandbox storage) and sent as a Bearer header.
 */
import { Preferences } from '@capacitor/preferences';
import { isNative } from './platform';

const KEY = 'ias_session_token';
let cached: string | null | undefined;

export async function getSessionToken(): Promise<string | null> {
  if (!isNative()) return null;
  if (cached !== undefined) return cached;
  const { value } = await Preferences.get({ key: KEY });
  cached = value;
  return value;
}

/** Store the token from a sign-in response (native only; ignored on web). */
export async function setSessionToken(token: string | null | undefined): Promise<void> {
  if (!isNative()) return;
  cached = token ?? null;
  if (token) await Preferences.set({ key: KEY, value: token });
  else await Preferences.remove({ key: KEY });
}
