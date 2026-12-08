/**
 * A short buzz for the moments that matter (signing, paying), in the
 * iPhone/Android app only. The web never vibrates, and phones without the
 * Vibration API simply skip it.
 */
import { isNative } from './platform';

export type HapticKind = 'tap' | 'success' | 'warning';

/** Vibration patterns in ms (on, off, on…). */
export const HAPTIC_PATTERNS: Record<HapticKind, number[]> = {
  tap: [10],
  success: [12, 40, 24],
  warning: [30, 60, 30],
};

export interface HapticOptions {
  /** Overrides the platform check (tests). */
  native?: boolean;
  /** Overrides the navigator (tests). */
  vibrate?: ((pattern: number | number[]) => boolean) | null;
}

/** Returns true when a vibration was requested. Never throws. */
export function haptic(kind: HapticKind, options: HapticOptions = {}): boolean {
  const native = options.native ?? isNative();
  if (!native) return false;
  try {
    const vibrate =
      options.vibrate !== undefined
        ? options.vibrate
        : typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function'
          ? navigator.vibrate.bind(navigator)
          : null;
    if (!vibrate) return false;
    return Boolean(vibrate(HAPTIC_PATTERNS[kind]));
  } catch {
    return false;
  }
}
