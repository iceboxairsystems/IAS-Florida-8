import { describe, expect, it } from 'vitest';
import { INTRO_SEEN_KEY, introSeen, markIntroSeen, snowParticles } from './intro';

function memoryStorage(): Pick<Storage, 'getItem' | 'setItem'> & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

describe('welcome intro', () => {
  it('plays once per device', () => {
    const storage = memoryStorage();
    expect(introSeen(storage)).toBe(false);
    markIntroSeen(storage);
    expect(storage.data.get(INTRO_SEEN_KEY)).toBe('1');
    expect(introSeen(storage)).toBe(true);
  });

  it('treats a blocked storage as already seen (never traps the person in a replaying intro)', () => {
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
    };
    expect(introSeen(blocked)).toBe(true);
    expect(() => markIntroSeen({ setItem: () => { throw new Error('blocked'); } })).not.toThrow();
  });

  it('draws the same gentle snow every time', () => {
    const a = snowParticles(14);
    const b = snowParticles(14);
    expect(a).toEqual(b);
    expect(a).toHaveLength(14);
    for (const flake of a) {
      expect(flake.x).toBeGreaterThanOrEqual(4);
      expect(flake.x).toBeLessThanOrEqual(96);
      expect(flake.size).toBeGreaterThanOrEqual(3);
      expect(flake.delay).toBeLessThanOrEqual(0.5);
    }
  });
});
