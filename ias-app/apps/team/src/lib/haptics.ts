/**
 * Light haptic feedback for the big technician actions. Only inside the native
 * app (Capacitor) and only when the device exposes the Vibration API; on the web
 * it does nothing, so a desktop browser never buzzes or logs a warning.
 */
import { isNative } from './platform';

export type HapticKind = 'tap' | 'success' | 'warning';

const PATTERNS: Record<HapticKind, number | number[]> = {
  tap: 10,
  success: [12, 40, 18],
  warning: [30, 50, 30],
};

export function canHaptic(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function' && isNative();
}

/** Returns true when a vibration was requested. */
export function haptic(kind: HapticKind = 'tap'): boolean {
  if (!canHaptic()) return false;
  try {
    return Boolean(navigator.vibrate(PATTERNS[kind]));
  } catch {
    return false;
  }
}
