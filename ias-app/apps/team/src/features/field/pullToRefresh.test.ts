import { describe, expect, it } from 'vitest';
import { PULL_THRESHOLD, pullDistance } from './pullToRefresh';

describe('pull-to-refresh distance', () => {
  it('opens with half the finger travel, only from the top of the page', () => {
    expect(pullDistance(100, 100, 0)).toBe(0);
    expect(pullDistance(100, 180, 0)).toBe(40);
    expect(pullDistance(100, 60, 0)).toBe(0); // dragging up
    expect(pullDistance(100, 300, 12)).toBe(0); // the list itself is scrolled
  });

  it('reaches the threshold and caps the travel', () => {
    expect(pullDistance(0, PULL_THRESHOLD * 2, 0)).toBe(PULL_THRESHOLD);
    expect(pullDistance(0, 1000, 0)).toBe(110);
  });
});
