import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { MotionConfig } from 'motion/react';
import { countUpDuration, useCountUp } from './countUp';

const reduced = ({ children }: { children: ReactNode }) => <MotionConfig reducedMotion="always">{children}</MotionConfig>;

describe('count-up numbers', () => {
  it('counts small changes quickly and caps big ones', () => {
    expect(countUpDuration(0, 0)).toBe(0);
    expect(countUpDuration(0, 50)).toBe(0.3);
    expect(countUpDuration(0, 2408)).toBe(0.6);
    expect(countUpDuration(0, 1_005_035)).toBe(0.9);
    expect(countUpDuration(0, 1_005_035, 0.5)).toBe(0.5);
  });

  it('shows the final amount at once when the phone asks for less motion', () => {
    const { result } = renderHook(() => useCountUp(30211), { wrapper: reduced });
    expect(result.current).toBe(30211);
  });

  it('starts from zero (or the given start) when it animates', () => {
    const { result } = renderHook(() => useCountUp(30211, { from: 100 }));
    expect(result.current).toBe(100);
  });

  it('can be switched off while data loads', () => {
    const { result } = renderHook(() => useCountUp(4900, { enabled: false }));
    expect(result.current).toBe(4900);
  });
});
