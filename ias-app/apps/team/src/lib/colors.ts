import type { AvatarColor } from '@ias/ui';

const ANCHORS: { tone: AvatarColor; hue: number }[] = [
  { tone: 'rose', hue: 350 },
  { tone: 'sunset', hue: 25 },
  { tone: 'gold', hue: 48 },
  { tone: 'mint', hue: 150 },
  { tone: 'ice', hue: 199 },
  { tone: 'indigo', hue: 236 },
  { tone: 'violet', hue: 268 },
];

/** "#0EA5E9" → { h, s, l } (h in degrees, s and l 0–1). Null for invalid colors. */
export function hexToHsl(hex: string): { h: number; s: number; l: number } | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s, l };
}

/** Technician calendar color (hex from the API) → the closest design-system avatar tone. */
export function techColor(hex: string | null | undefined): AvatarColor {
  const hsl = hex ? hexToHsl(hex) : null;
  if (!hsl) return 'slate';
  if (hsl.s < 0.18) return 'slate';
  let best = ANCHORS[0]!;
  let bestDistance = Infinity;
  for (const anchor of ANCHORS) {
    const diff = Math.abs(hsl.h - anchor.hue);
    const distance = Math.min(diff, 360 - diff);
    if (distance < bestDistance) {
      best = anchor;
      bestDistance = distance;
    }
  }
  return best.tone;
}

/** Calendar colors the owner can pick for a team member. */
export const STAFF_COLORS = ['#0EA5E9', '#22C55E', '#F97316', '#8B5CF6', '#EAB308', '#F43F5E', '#6366F1', '#14B8A6', '#64748B'] as const;
