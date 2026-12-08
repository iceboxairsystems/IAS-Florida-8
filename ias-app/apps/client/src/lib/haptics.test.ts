import { describe, expect, it, vi } from 'vitest';
import { HAPTIC_PATTERNS, haptic } from './haptics';

describe('haptic', () => {
  it('never vibrates on the web', () => {
    const vibrate = vi.fn(() => true);
    expect(haptic('success', { native: false, vibrate })).toBe(false);
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('buzzes with the pattern of the moment in the native app', () => {
    const vibrate = vi.fn(() => true);
    expect(haptic('success', { native: true, vibrate })).toBe(true);
    expect(vibrate).toHaveBeenCalledWith(HAPTIC_PATTERNS.success);
    haptic('tap', { native: true, vibrate });
    expect(vibrate).toHaveBeenLastCalledWith([10]);
  });

  it('is a no-op on phones without the Vibration API, and never throws', () => {
    expect(haptic('tap', { native: true, vibrate: null })).toBe(false);
    const broken = vi.fn(() => {
      throw new Error('nope');
    });
    expect(haptic('warning', { native: true, vibrate: broken })).toBe(false);
  });
});
