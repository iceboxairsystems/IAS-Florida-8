/**
 * Push notifications in the iPhone/Android app (the web app does nothing).
 *
 * - Permission: never asked at launch. Asked once after the customer
 *   requests a visit (askAfterVisitRequest: "we'll tell you when it's
 *   scheduled"), or when they turn notifications on in Account (PushToggle).
 * - Token: Capacitor gives an APNs token (iPhone) or a Firebase token
 *   (Android) through the `registration` event, on every register() — so a
 *   refreshed token reaches the API at the next launch (PushSetup). It is
 *   POSTed to /portal/push-devices and remembered on the phone; a replaced
 *   token is removed from the API first.
 * - Off in Account: the token is DELETEd and the phone remembers the choice
 *   (no silent re-registration). Sign-out DELETEs it too (unregisterPush).
 * - Tap: the payload's `path` opens the related screen (paths.ts).
 */
import { Preferences } from '@capacitor/preferences';
import { PushNotifications } from '@capacitor/push-notifications';
import { api } from '../lib/api';
import { getPlatform, isNative } from '../lib/platform';
import { notificationPath } from './paths';

const TOKEN_KEY = 'ias_push_token';
const ASKED_KEY = 'ias_push_asked';
/** "1" when the customer turned notifications off in Account. */
const OFF_KEY = 'ias_push_off';
const DEVICES = '/portal/push-devices';
/** Window event fired when this phone's notification state changes (PushToggle listens). */
export const PUSH_CHANGED_EVENT = 'ias:push-changed';
const changed = () => window.dispatchEvent(new Event(PUSH_CHANGED_EVENT));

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

async function flag(key: string): Promise<boolean> {
  return (await Preferences.get({ key })).value === '1';
}

/** True when this phone has a token registered with the API (and the customer didn't turn it off). */
export async function pushIsOn(): Promise<boolean> {
  if (!isNative() || (await flag(OFF_KEY))) return false;
  return (await pushPermission()) === 'granted' && Boolean((await Preferences.get({ key: TOKEN_KEY })).value);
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
  if (permission === 'granted') {
    await Preferences.remove({ key: OFF_KEY });
    await PushNotifications.register();
  }
  return permission;
}

/** App start (signed in): refresh the token if notifications were allowed and not turned off. */
export async function refreshPush(): Promise<void> {
  if (!isNative() || (await flag(OFF_KEY))) return;
  await enablePush({ ask: false });
}

/** After a visit request: ask once, unless the customer already answered or turned it off. */
export async function askAfterVisitRequest(): Promise<void> {
  try {
    if (!isNative() || (await flag(OFF_KEY)) || (await flag(ASKED_KEY))) return;
    await enablePush({ ask: true });
  } catch {
    /* Notifications are a nice-to-have here. */
  }
}

/** Sends this phone's token to the API (first registration and token refresh). */
export async function saveDeviceToken(token: string): Promise<void> {
  if (await flag(OFF_KEY)) return;
  const { value: previous } = await Preferences.get({ key: TOKEN_KEY });
  if (previous && previous !== token) {
    await api.delete(`${DEVICES}/${encodeURIComponent(previous)}`).catch(() => undefined);
  }
  await api.post(DEVICES, { platform: getPlatform(), token });
  await Preferences.set({ key: TOKEN_KEY, value: token });
  changed();
}

async function forgetToken(): Promise<void> {
  const { value: token } = await Preferences.get({ key: TOKEN_KEY });
  if (!token) return;
  await Preferences.remove({ key: TOKEN_KEY });
  await api.delete(`${DEVICES}/${encodeURIComponent(token)}`);
}

/** Account switch off: no more notifications on this phone until turned on again. */
export async function turnPushOff(): Promise<void> {
  await Preferences.set({ key: OFF_KEY, value: '1' });
  try {
    await forgetToken();
  } finally {
    changed();
  }
}

/** Sign-out: this phone stops receiving the signed-in customer's notifications. Never throws. */
export async function unregisterPush(): Promise<void> {
  if (!isNative()) return;
  try {
    await forgetToken();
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
