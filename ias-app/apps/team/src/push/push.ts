/**
 * Push notifications in the iPhone/Android app (the web app does nothing).
 *
 * - Permission: asked once, right after the first sign-in on the phone
 *   (PushSetup). Later launches only refresh the token when it was allowed.
 * - Token: Capacitor gives an APNs token (iPhone) or a Firebase token
 *   (Android) through the `registration` event, on every register() — so a
 *   refreshed token reaches the API at the next launch. It is POSTed to
 *   /team/push-devices and remembered on the phone; a replaced token is
 *   removed from the API first.
 * - Sign-out: the token is DELETEd before the session ends (unregisterPush),
 *   so the phone stops getting this person's notifications.
 * - Tap: the payload's `path` opens the related screen (paths.ts).
 */
import { Preferences } from '@capacitor/preferences';
import { PushNotifications } from '@capacitor/push-notifications';
import { api } from '../lib/api';
import { getPlatform, isNative } from '../lib/platform';
import { notificationPath } from './paths';

const TOKEN_KEY = 'ias_push_token';
const ASKED_KEY = 'ias_push_asked';
const DEVICES = '/team/push-devices';

export type PushPermission = 'granted' | 'denied' | 'prompt' | 'unsupported';

const toPermission = (receive: string): PushPermission =>
  receive === 'granted' ? 'granted' : receive === 'denied' ? 'denied' : 'prompt';

export async function pushPermission(): Promise<PushPermission> {
  if (!isNative()) return 'unsupported';
  try {
    return toPermission((await PushNotifications.checkPermissions()).receive);
  } catch {
    return 'unsupported';
  }
}

/** True once the system question was shown on this phone (we never ask twice). */
export async function wasAsked(): Promise<boolean> {
  return (await Preferences.get({ key: ASKED_KEY })).value === '1';
}

/**
 * Registers for notifications when allowed. With `ask`, shows the system
 * question if it was never answered. The token arrives in the `registration`
 * listener (listenForPush), which must be added before this is called.
 */
export async function enablePush({ ask }: { ask: boolean }): Promise<PushPermission> {
  let permission = await pushPermission();
  if (permission === 'prompt' && ask) {
    await Preferences.set({ key: ASKED_KEY, value: '1' });
    permission = toPermission((await PushNotifications.requestPermissions()).receive);
  }
  if (permission === 'granted') await PushNotifications.register();
  return permission;
}

/** Sends this phone's token to the API (first registration and token refresh). */
export async function saveDeviceToken(token: string): Promise<void> {
  const { value: previous } = await Preferences.get({ key: TOKEN_KEY });
  if (previous && previous !== token) {
    await api.delete(`${DEVICES}/${encodeURIComponent(previous)}`).catch(() => undefined);
  }
  await api.post(DEVICES, { platform: getPlatform(), token });
  await Preferences.set({ key: TOKEN_KEY, value: token });
}

/** Sign-out: this phone stops receiving the signed-in person's notifications. Never throws. */
export async function unregisterPush(): Promise<void> {
  if (!isNative()) return;
  try {
    const { value: token } = await Preferences.get({ key: TOKEN_KEY });
    if (!token) return;
    await Preferences.remove({ key: TOKEN_KEY });
    await api.delete(`${DEVICES}/${encodeURIComponent(token)}`);
  } catch {
    /* Signing out matters more; the API drops dead tokens when Apple/Google report them. */
  }
}

/** Listens for tokens and taps. Resolves once the listeners are in place; call the result to stop. */
export async function listenForPush(handlers: {
  onToken: (token: string) => void;
  onOpen: (path: string) => void;
}): Promise<() => void> {
  if (!isNative()) return () => undefined;
  const handles = await Promise.all([
    PushNotifications.addListener('registration', ({ value }) => handlers.onToken(value)),
    PushNotifications.addListener('registrationError', ({ error }) => console.warn('Push registration failed', error)),
    PushNotifications.addListener('pushNotificationActionPerformed', ({ notification }) => {
      const path = notificationPath(notification?.data);
      if (path) handlers.onOpen(path);
    }),
  ]);
  return () => {
    for (const handle of handles) void handle.remove();
  };
}
