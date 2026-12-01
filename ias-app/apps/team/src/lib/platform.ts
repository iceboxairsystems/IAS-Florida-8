import { Capacitor } from '@capacitor/core';
import type { ClientPlatform } from '@ias/shared';

/** "ios" | "android" inside the native app, "web" in a browser. */
export function getPlatform(): ClientPlatform {
  const platform = Capacitor.getPlatform();
  return platform === 'ios' || platform === 'android' ? platform : 'web';
}

export const isNative = (): boolean => getPlatform() !== 'web';
