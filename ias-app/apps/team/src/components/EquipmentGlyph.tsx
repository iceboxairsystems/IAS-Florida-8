/**
 * Isometric glyphs for HVAC equipment, one per EquipmentType, drawn as SVG on
 * the brand ice tile. `equipmentGlyphUrl` returns a data: URI so the glyph can be
 * shown by anything that takes an image URL (EquipmentCard's `photoUrl`);
 * <EquipmentGlyph /> renders the same drawing inline.
 */
import type { EquipmentType } from '@ias/shared';

type Face = 'top' | 'left' | 'right';

const COS = 0.866;
const SIN = 0.5;

const INK = '#03121f';
const FACE = { top: 'rgba(255,255,255,0.96)', left: 'rgba(255,255,255,0.8)', right: 'rgba(255,255,255,0.62)' } as const;
const TILE: Record<'ice' | 'slate', [string, string]> = {
  ice: ['#7dd3fc', '#0ea5e9'],
  slate: ['#cbd5e1', '#64748b'],
};

/** Screen position of a point in the isometric space (x right-down, y left-down, z up). */
function iso(x: number, y: number, z: number, ox: number, oy: number): [number, number] {
  return [ox + (x - y) * COS, oy + (x + y) * SIN - z];
}

function points(list: [number, number][]): string {
  return list.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
}

interface BoxSpec {
  x: number;
  y: number;
  z: number;
  w: number;
  d: number;
  h: number;
}

/** A box with lit top, mid left face and shaded right face, plus hairline edges. */
function box({ x, y, z, w, d, h }: BoxSpec, ox: number, oy: number): string {
  const p = (px: number, py: number, pz: number) => iso(px, py, pz, ox, oy);
  const top = [p(x, y, z + h), p(x + w, y, z + h), p(x + w, y + d, z + h), p(x, y + d, z + h)];
  const left = [p(x, y + d, z), p(x + w, y + d, z), p(x + w, y + d, z + h), p(x, y + d, z + h)];
  const right = [p(x + w, y, z), p(x + w, y + d, z), p(x + w, y + d, z + h), p(x + w, y, z + h)];
  const stroke = `stroke="${INK}" stroke-opacity="0.35" stroke-width="0.6" stroke-linejoin="round"`;
  return (
    `<polygon points="${points(left)}" fill="${FACE.left}" ${stroke}/>` +
    `<polygon points="${points(right)}" fill="${FACE.right}" ${stroke}/>` +
    `<polygon points="${points(top)}" fill="${FACE.top}" ${stroke}/>`
  );
}

/**
 * Transform that maps face-local coordinates (u across, v up or deep) onto the screen.
 * Draw details in local units, wrap them in <g transform="…">.
 */
function faceTransform(face: Face, origin: [number, number, number], ox: number, oy: number): string {
  const [ex, ey] = iso(origin[0], origin[1], origin[2], ox, oy);
  if (face === 'top') return `matrix(${COS} ${SIN} ${-COS} ${SIN} ${ex.toFixed(2)} ${ey.toFixed(2)})`;
  if (face === 'left') return `matrix(${COS} ${SIN} 0 -1 ${ex.toFixed(2)} ${ey.toFixed(2)})`;
  return `matrix(${-COS} ${SIN} 0 -1 ${ex.toFixed(2)} ${ey.toFixed(2)})`;
}

function on(face: Face, origin: [number, number, number], ox: number, oy: number, inner: string): string {
  return `<g transform="${faceTransform(face, origin, ox, oy)}">${inner}</g>`;
}

const ink = (extra = '') => `fill="none" stroke="${INK}" stroke-opacity="0.8" stroke-linecap="round" ${extra}`;

/** Fan: ring + hub + three blades, in local coordinates. */
function fan(cx: number, cy: number, r: number): string {
  const blades = [0, 120, 240]
    .map((a) => `<path d="M${cx} ${cy} q ${r * 0.55} ${-r * 0.35} ${r * 0.85} 0" transform="rotate(${a} ${cx} ${cy})" ${ink('stroke-width="1.1"')}/>`)
    .join('');
  return (
    `<circle cx="${cx}" cy="${cy}" r="${r}" ${ink('stroke-width="1.1"')}/>` +
    blades +
    `<circle cx="${cx}" cy="${cy}" r="${r * 0.18}" fill="${INK}" fill-opacity="0.8"/>`
  );
}

/** Horizontal louvers across a face. */
function louvers(x0: number, x1: number, ys: number[]): string {
  return ys.map((y) => `<line x1="${x0}" y1="${y}" x2="${x1}" y2="${y}" ${ink('stroke-width="0.9"')}/>`).join('');
}

function flame(cx: number, baseY: number, h: number): string {
  const w = h * 0.55;
  return `<path d="M${cx} ${baseY + h} c ${-w} ${-h * 0.45} ${-w * 0.4} ${-h * 0.75} ${w * 0.15} ${-h} c ${w * 0.45} ${h * 0.35} ${w * 0.9} ${h * 0.6} ${w * 0.1} ${h * 1.1} z" fill="${INK}" fill-opacity="0.78"/>`;
}

function sparkle(cx: number, cy: number, r: number): string {
  return `<path d="M${cx} ${cy - r} q ${r * 0.18} ${r * 0.82} ${r} ${r} q ${-r * 0.82} ${r * 0.18} ${-r} ${r} q ${-r * 0.18} ${-r * 0.82} ${-r} ${-r} q ${r * 0.82} ${-r * 0.18} ${r} ${-r} z" fill="${INK}" fill-opacity="0.8"/>`;
}

interface Drawing {
  /** Boxes, back to front. */
  boxes: BoxSpec[];
  /** Face details, drawn after the boxes. */
  details?: (ox: number, oy: number) => string;
}

const DRAWINGS: Record<EquipmentType, Drawing> = {
  condenser: {
    boxes: [{ x: 0, y: 0, z: 0, w: 22, d: 22, h: 16 }],
    details: (ox, oy) =>
      on('top', [0, 0, 16], ox, oy, fan(11, 11, 7.5)) +
      on('left', [0, 22, 0], ox, oy, louvers(3, 19, [4, 7, 10, 13])) +
      on('right', [22, 22, 0], ox, oy, louvers(3, 19, [4, 7, 10, 13])),
  },
  heat_pump: {
    boxes: [{ x: 0, y: 0, z: 0, w: 22, d: 22, h: 16 }],
    details: (ox, oy) =>
      on('top', [0, 0, 16], ox, oy, fan(11, 11, 7.5)) +
      on('left', [0, 22, 0], ox, oy, louvers(3, 19, [4, 7, 10, 13])) +
      on(
        'right',
        [22, 22, 0],
        ox,
        oy,
        `<path d="M5 5 l5 0 l-1.6 -1.6 M10 5 l-1.6 1.6" ${ink('stroke-width="1.1"')}/>` +
          `<path d="M17 11 l-5 0 l1.6 -1.6 M12 11 l1.6 1.6" ${ink('stroke-width="1.1"')}/>`,
      ),
  },
  air_handler: {
    boxes: [{ x: 0, y: 0, z: 0, w: 14, d: 14, h: 30 }],
    details: (ox, oy) =>
      on(
        'left',
        [0, 14, 0],
        ox,
        oy,
        `<rect x="2.5" y="20" width="9" height="6" rx="0.8" ${ink('stroke-width="0.9"')}/>` +
          louvers(3.5, 10.5, [22, 24]) +
          fan(7, 9, 4.5),
      ),
  },
  furnace: {
    boxes: [{ x: 0, y: 0, z: 0, w: 14, d: 14, h: 28 }],
    details: (ox, oy) =>
      on('left', [0, 14, 0], ox, oy, `<rect x="2.5" y="4" width="9" height="12" rx="1" ${ink('stroke-width="0.9"')}/>` + flame(7, 5.5, 8)) +
      on('top', [0, 0, 28], ox, oy, `<circle cx="7" cy="7" r="2.2" ${ink('stroke-width="1"')}/>`),
  },
  mini_split: {
    boxes: [{ x: 0, y: 0, z: 0, w: 30, d: 8, h: 10 }],
    details: (ox, oy) =>
      on('left', [0, 8, 0], ox, oy, louvers(3, 27, [2.2, 4.2]) + `<circle cx="26" cy="7.5" r="0.9" fill="${INK}" fill-opacity="0.8"/>`),
  },
  package_unit: {
    boxes: [
      { x: 2, y: 2, z: 0, w: 24, d: 16, h: 3 },
      { x: 0, y: 0, z: 3, w: 28, d: 20, h: 13 },
    ],
    details: (ox, oy) =>
      on('top', [0, 0, 16], ox, oy, fan(8, 10, 5.2) + fan(20, 10, 5.2)) +
      on('left', [0, 20, 3], ox, oy, louvers(3, 25, [3.5, 6.5, 9.5])),
  },
  fan_coil: {
    boxes: [{ x: 0, y: 0, z: 0, w: 22, d: 12, h: 12 }],
    details: (ox, oy) => on('left', [0, 12, 0], ox, oy, fan(6.5, 6, 4) + louvers(13, 20, [3, 5.5, 8, 10.5])),
  },
  ahu: {
    boxes: [
      { x: 0, y: 0, z: 0, w: 32, d: 16, h: 16 },
      { x: 20, y: 5, z: 16, w: 6, d: 6, h: 6 },
    ],
    details: (ox, oy) =>
      on(
        'left',
        [0, 16, 0],
        ox,
        oy,
        `<line x1="16" y1="1" x2="16" y2="15" ${ink('stroke-width="0.9"')}/>` + fan(8, 8, 4.5) + louvers(19, 29, [4, 6.5, 9, 11.5]),
      ),
  },
  chiller: {
    boxes: [{ x: 0, y: 0, z: 0, w: 30, d: 16, h: 18 }],
    details: (ox, oy) =>
      on(
        'left',
        [0, 16, 0],
        ox,
        oy,
        `<rect x="2.5" y="3" width="11" height="12" rx="1" ${ink('stroke-width="0.9"')}/>` + louvers(4, 12, [6, 9, 12]) + fan(22, 9, 4.5),
      ) +
      on(
        'right',
        [30, 16, 0],
        ox,
        oy,
        `<line x1="3" y1="5" x2="13" y2="5" ${ink('stroke-width="2"')}/><line x1="3" y1="11" x2="13" y2="11" ${ink('stroke-width="2"')}/>`,
      ),
  },
  cooling_tower: {
    boxes: [
      { x: 0, y: 0, z: 0, w: 22, d: 22, h: 20 },
      { x: 5, y: 5, z: 20, w: 12, d: 12, h: 4 },
    ],
    details: (ox, oy) =>
      on('top', [5, 5, 24], ox, oy, fan(6, 6, 4.6)) +
      on('left', [0, 22, 0], ox, oy, louvers(3, 19, [5, 8, 11, 14, 17])) +
      on('right', [22, 22, 0], ox, oy, louvers(3, 19, [5, 8, 11, 14, 17])),
  },
  thermostat: {
    boxes: [{ x: 0, y: 0, z: 0, w: 5, d: 20, h: 24 }],
    details: (ox, oy) =>
      on(
        'left',
        [0, 20, 0],
        ox,
        oy,
        `<circle cx="10" cy="14" r="6" ${ink('stroke-width="1.1"')}/>` +
          `<path d="M10 14 l3.2 -3.2" ${ink('stroke-width="1.3"')}/>` +
          `<rect x="6" y="3" width="8" height="3.5" rx="0.7" fill="${INK}" fill-opacity="0.75"/>`,
      ),
  },
  air_quality: {
    boxes: [{ x: 0, y: 0, z: 0, w: 12, d: 12, h: 24 }],
    details: (ox, oy) =>
      on('left', [0, 12, 0], ox, oy, sparkle(6, 15, 4) + sparkle(9.5, 6, 2) + louvers(2.5, 9.5, [3, 5])),
  },
  split_system: {
    boxes: [
      { x: -4, y: 16, z: 15, w: 18, d: 5, h: 7 },
      { x: 4, y: 0, z: 0, w: 18, d: 18, h: 13 },
    ],
    details: (ox, oy) =>
      on('top', [4, 0, 13], ox, oy, fan(9, 9, 6)) +
      on('left', [-4, 21, 15], ox, oy, louvers(2, 16, [1.8, 3.6])) +
      on('left', [4, 18, 0], ox, oy, louvers(3, 15, [3.5, 6, 8.5])),
  },
  other: {
    boxes: [{ x: 0, y: 0, z: 0, w: 20, d: 20, h: 14 }],
    details: (ox, oy) =>
      on(
        'left',
        [0, 20, 0],
        ox,
        oy,
        `<path d="M6 10.5 l5 -5 a2.4 2.4 0 1 1 2 -2 l-5 5 z" ${ink('stroke-width="1.1" stroke-linejoin="round"')}/>`,
      ),
  },
};

/** Screen offsets that center the drawing in a 64 × 64 tile. */
function center(boxes: BoxSpec[]): [number, number] {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const b of boxes) {
    for (const [x, y, z] of [
      [b.x, b.y, b.z + b.h],
      [b.x + b.w, b.y, b.z + b.h],
      [b.x, b.y + b.d, b.z + b.h],
      [b.x + b.w, b.y + b.d, b.z],
      [b.x + b.w, b.y, b.z],
      [b.x, b.y + b.d, b.z],
    ] as const) {
      const [sx, sy] = iso(x, y, z, 0, 0);
      minX = Math.min(minX, sx);
      maxX = Math.max(maxX, sx);
      minY = Math.min(minY, sy);
      maxY = Math.max(maxY, sy);
    }
  }
  return [32 - (minX + maxX) / 2, 32 - (minY + maxY) / 2];
}

export function equipmentGlyphSvg(type: EquipmentType, options: { tile?: 'ice' | 'slate'; id?: string } = {}): string {
  const drawing = DRAWINGS[type] ?? DRAWINGS.other;
  const [ox, oy] = center(drawing.boxes);
  const [c1, c2] = TILE[options.tile ?? 'ice'];
  const gid = options.id ?? `g-${type}`;
  const front = drawing.boxes[drawing.boxes.length - 1]!;
  const [sx, sy] = iso(front.x + front.w / 2, front.y + front.d / 2, front.z, ox, oy);
  const shadow = `<ellipse cx="${sx.toFixed(2)}" cy="${(sy + 2).toFixed(2)}" rx="${(front.w * 0.95).toFixed(2)}" ry="${(front.d * 0.42).toFixed(2)}" fill="${INK}" fill-opacity="0.22"/>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" role="img" aria-hidden="true">` +
    `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs>` +
    `<rect width="64" height="64" rx="14" fill="url(#${gid})"/>` +
    shadow +
    drawing.boxes.map((b) => box(b, ox, oy)).join('') +
    (drawing.details?.(ox, oy) ?? '') +
    `</svg>`
  );
}

const cache = new Map<string, string>();

/** data: URI of the glyph, memoized per type and tile. */
export function equipmentGlyphUrl(type: EquipmentType, tile: 'ice' | 'slate' = 'ice'): string {
  const key = `${type}/${tile}`;
  let url = cache.get(key);
  if (!url) {
    url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(equipmentGlyphSvg(type, { tile }))}`;
    cache.set(key, url);
  }
  return url;
}

/** Inline glyph (e.g. in a list or a picker). */
export function EquipmentGlyph({ type, size = 40, retired, className }: { type: EquipmentType; size?: number; retired?: boolean; className?: string }) {
  return (
    <img
      src={equipmentGlyphUrl(type, retired ? 'slate' : 'ice')}
      width={size}
      height={size}
      alt=""
      aria-hidden
      draggable={false}
      className={className}
      style={{ width: size, height: size }}
    />
  );
}
