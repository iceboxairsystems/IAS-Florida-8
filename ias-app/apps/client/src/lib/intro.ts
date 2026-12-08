/** The one-time welcome animation: remembered per device, never shown twice. */

export const INTRO_SEEN_KEY = 'ias.client.intro';

export function introSeen(storage: Pick<Storage, 'getItem'> | null = safeStorage()): boolean {
  try {
    return storage?.getItem(INTRO_SEEN_KEY) === '1';
  } catch {
    return true;
  }
}

export function markIntroSeen(storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try {
    storage?.setItem(INTRO_SEEN_KEY, '1');
  } catch {
    /* private mode: it just plays again next time */
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Deterministic snow particles (position, size, delay) so the scene is the same each time. */
export function snowParticles(count = 14): { x: number; size: number; delay: number; drift: number }[] {
  const out: { x: number; size: number; delay: number; drift: number }[] = [];
  let seed = 7;
  const next = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
  for (let i = 0; i < count; i++) {
    out.push({
      x: Math.round(4 + next() * 92),
      size: Math.round(3 + next() * 5),
      delay: Math.round(next() * 500) / 1000,
      drift: Math.round((next() - 0.5) * 40),
    });
  }
  return out;
}
