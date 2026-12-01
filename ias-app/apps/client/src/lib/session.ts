/**
 * Where the session credential lives.
 * - Web: an HttpOnly cookie set by the API. JavaScript never sees it (XSS can't steal it).
 * - iPhone/Android: the API returns a token, kept in the iOS Keychain / Android
 *   Keystore (never synced to iCloud) and sent as a Bearer header.
 */
import { SecureStorage } from '@aparajita/capacitor-secure-storage';
import { Preferences } from '@capacitor/preferences';
import { isNative } from './platform';

const KEY = 'ias_session_token';
let cached: string | null | undefined;
let ready: Promise<void> | null = null;

/** One-time setup: no iCloud Keychain sync, and move a token saved by older builds out of Preferences. */
function prepare(): Promise<void> {
  ready ??= (async () => {
    await SecureStorage.setSynchronize(false);
    const { value: legacy } = await Preferences.get({ key: KEY });
    if (legacy) {
      await SecureStorage.setItem(KEY, legacy);
      await Preferences.remove({ key: KEY });
    }
  })();
  return ready;
}

export async function getSessionToken(): Promise<string | null> {
  if (!isNative()) return null;
  if (cached !== undefined) return cached;
  await prepare();
  cached = await SecureStorage.getItem(KEY);
  return cached;
}

/** Store the token from a sign-in response (native only; ignored on web). */
export async function setSessionToken(token: string | null | undefined): Promise<void> {
  if (!isNative()) return;
  await prepare();
  cached = token ?? null;
  if (token) await SecureStorage.setItem(KEY, token);
  else await SecureStorage.removeItem(KEY);
}
