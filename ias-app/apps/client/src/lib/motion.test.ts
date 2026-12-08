import { afterEach, describe, expect, it, vi } from 'vitest';
import { pageKey, pageVariants, prefersReducedMotion, riseItem, staggerParent } from './motion';

afterEach(() => vi.restoreAllMocks());

describe('motion vocabulary', () => {
  it('keys page transitions by path only, so ?tab= changes do not replay them', () => {
    expect(pageKey({ pathname: '/visits' })).toBe('/visits');
    expect(pageKey({ pathname: '/visits/' })).toBe('/visits');
    expect(pageKey({ pathname: '/' })).toBe('/');
  });

  it('keeps the page change short (≤ 220 ms in, ≤ 120 ms out) with the 12 px slide', () => {
    const enter = pageVariants.enter as { transition: { duration: number } };
    const exit = pageVariants.exit as { transition: { duration: number } };
    expect(pageVariants.initial).toMatchObject({ opacity: 0, y: 12 });
    expect(enter.transition.duration).toBeLessThanOrEqual(0.22);
    expect(exit.transition.duration).toBeLessThanOrEqual(0.12);
  });

  it('staggers children and keeps each reveal under 360 ms', () => {
    const parent = staggerParent(0.08, 0.2).show as { transition: { staggerChildren: number; delayChildren: number } };
    expect(parent.transition).toEqual({ staggerChildren: 0.08, delayChildren: 0.2 });
    const show = riseItem.show as { transition: { duration: number } };
    expect(show.transition.duration).toBeLessThanOrEqual(0.36);
  });

  it('reads the reduce-motion preference', () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList,
    );
    expect(prefersReducedMotion()).toBe(true);
  });
});
