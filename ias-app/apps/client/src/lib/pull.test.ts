import { describe, expect, it } from 'vitest';
import { PULL_MAX, PULL_THRESHOLD, canStartPull, pullDistance, pullProgress } from './pull';

describe('pull to refresh', () => {
  it('follows the finger at first, then rubber-bands and stops', () => {
    expect(pullDistance(-10)).toBe(0);
    expect(pullDistance(20)).toBe(20);
    expect(pullDistance(36)).toBe(36);
    expect(pullDistance(76)).toBe(56);
    expect(pullDistance(1000)).toBe(PULL_MAX);
  });

  it('reports progress toward the release point, clamped to 0..1', () => {
    expect(pullProgress(0)).toBe(0);
    expect(pullProgress(PULL_THRESHOLD / 2)).toBeCloseTo(0.5);
    expect(pullProgress(PULL_THRESHOLD * 3)).toBe(1);
  });

  it('only starts from the top of the page on a touch screen', () => {
    expect(canStartPull(0, true)).toBe(true);
    expect(canStartPull(12, true)).toBe(false);
    expect(canStartPull(0, false)).toBe(false);
  });
});
