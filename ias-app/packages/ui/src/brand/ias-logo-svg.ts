/**
 * The official IAS Florida logo as plain SVG strings (no React), for places
 * that can't render components: PDF and e-mail generation, icon rendering
 * (scripts/brand-assets.mjs), documentation files.
 *
 * Geometry comes from ./logo-geometry.ts (generated: Manrope outlines with the
 * lockup baked in). Colors and the three color modes live here, so the React
 * components in ./ias-logo.tsx and these strings always agree.
 *
 * Modes
 * - onDark  (default): the original. White "IAS", cyan mark, orange bar and "FLORIDA LLC".
 * - onLight: for the sol theme and white paper. Navy "IAS"; mark, bar and "FLORIDA LLC" unchanged.
 * - mono:    one color (black for stickers and printed documents, white for dark fabric).
 */
import { LOGO_GEOMETRY as G } from './logo-geometry';

export type LogoMode = 'onDark' | 'onLight' | 'mono';

export const BRAND_COLORS = {
  /** App and icon background (navy-950). */
  navy: '#050b14',
  /** "IAS" on light surfaces (navy-900). */
  ink: '#0a1929',
  /** Divider bar and "FLORIDA LLC" (sunset-500). */
  orange: '#f97316',
  /** Mark gradient, top → bottom (measured on the official artwork). */
  markTop: '#68ddff',
  markBottom: '#04c7ff',
  /** "IAS" on dark surfaces: white with the faint fall-off of the original. */
  iasTop: '#ffffff',
  iasBottom: '#e2e8f0',
} as const;

export interface LogoPalette {
  markTop: string;
  markBottom: string;
  iasTop: string;
  iasBottom: string;
  accent: string;
}

/** Colors of every part of the logo in a mode (`color` is the mono ink). */
export function logoPalette(mode: LogoMode = 'onDark', color = '#000000'): LogoPalette {
  const c = BRAND_COLORS;
  switch (mode) {
    case 'mono':
      return { markTop: color, markBottom: color, iasTop: color, iasBottom: color, accent: color };
    case 'onLight':
      return {
        markTop: c.markTop,
        markBottom: c.markBottom,
        iasTop: c.ink,
        iasBottom: c.ink,
        accent: c.orange,
      };
    default:
      return {
        markTop: c.markTop,
        markBottom: c.markBottom,
        iasTop: c.iasTop,
        iasBottom: c.iasBottom,
        accent: c.orange,
      };
  }
}

export { G as LOGO_GEOMETRY };

/** Width ÷ height of the full lockup, with `padding` lockup units of clear space around it. */
export function logoAspect(padding = 0): number {
  return (G.lockup.width + 2 * padding) / (G.lockup.height + 2 * padding);
}

export interface LogoSvgOptions {
  mode?: LogoMode;
  /** Ink for `mode: 'mono'`. Default black. */
  color?: string;
  /** Prefix of gradient ids (unique per document when several logos are inlined). */
  id?: string;
  /** Clear space around the artwork, in lockup units (the mark is 100). */
  padding?: number;
  /** Fills the canvas (e.g. navy behind the dark version). Default transparent. */
  background?: string | null;
  /** Accessible name; without it the SVG is decorative (aria-hidden). */
  title?: string;
}

const num = (n: number) => String(Math.round(n * 1000) / 1000);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

function gradient(id: string, from: string, to: string, y1: number, y2: number): string {
  if (from === to) return '';
  return `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="${num(y1)}" x2="0" y2="${num(y2)}"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>`;
}

const paint = (id: string, from: string, to: string) => (from === to ? from : `url(#${id})`);

/**
 * The asterisk as one nonzero-filled path: four identical bars (0°, 45°, 90°,
 * 135°) of thickness `arm` crossing the centre of a `size` square. The official
 * proportion is `LOGO_GEOMETRY.mark` (arm 10 of 100); a thicker arm only for
 * icons under 32 px, where 1 px arms would vanish.
 */
export function markPath(size: number = G.mark.size, arm: number = G.mark.arm): string {
  const c = size / 2;
  const half = arm / 2;
  let d = '';
  for (const deg of [0, 45, 90, 135]) {
    const a = (deg * Math.PI) / 180;
    const [ux, uy] = [Math.cos(a), Math.sin(a)];
    const [vx, vy] = [-uy, ux];
    const corners = [
      [c - c * ux - half * vx, c - c * uy - half * vy],
      [c + c * ux - half * vx, c + c * uy - half * vy],
      [c + c * ux + half * vx, c + c * uy + half * vy],
      [c - c * ux + half * vx, c - c * uy + half * vy],
    ];
    d += `M${corners.map(([x, y]) => `${num(x!)} ${num(y!)}`).join('L')}Z`;
  }
  return d;
}

/** `<defs>` + the mark path, in the 0–100 mark box. Shared by the mark and the full logo. */
export function markInnerSvg(palette: LogoPalette, id: string, arm: number = G.mark.arm): string {
  const defs = gradient(`${id}-mark`, palette.markTop, palette.markBottom, 0, G.mark.size);
  const d = arm === G.mark.arm ? G.mark.path : markPath(G.mark.size, arm);
  return `${defs ? `<defs>${defs}</defs>` : ''}<path d="${d}" fill="${paint(`${id}-mark`, palette.markTop, palette.markBottom)}"/>`;
}

/** The bar and both wordmark lines, in lockup coordinates. */
export function wordmarkInnerSvg(palette: LogoPalette, id: string, withBar = true): string {
  const defs = gradient(`${id}-ias`, palette.iasTop, palette.iasBottom, G.ias.top, G.ias.baseline);
  const ias = paint(`${id}-ias`, palette.iasTop, palette.iasBottom);
  return (
    (defs ? `<defs>${defs}</defs>` : '') +
    (withBar
      ? `<rect x="${G.bar.x}" y="${G.bar.y}" width="${G.bar.width}" height="${G.bar.height}" fill="${palette.accent}"/>`
      : '') +
    `<path d="${G.ias.path}" fill="${ias}" stroke="${ias}" stroke-width="${G.ias.strokeWidth}" stroke-linejoin="round"/>` +
    `<path d="${G.florida.path}" fill="${palette.accent}" stroke="${palette.accent}" stroke-width="${G.florida.strokeWidth}" stroke-linejoin="round"/>`
  );
}

function svgOpen(width: number, height: number, viewBox: string, title?: string): string {
  const a11y = title ? ` role="img" aria-label="${esc(title)}"` : ' aria-hidden="true"';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${num(width)}" height="${num(height)}" viewBox="${viewBox}"${a11y}>${title ? `<title>${esc(title)}</title>` : ''}`;
}

function backgroundRect(
  background: string | null | undefined,
  x: number,
  y: number,
  w: number,
  h: number,
): string {
  return background
    ? `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" fill="${background}"/>`
    : '';
}

/** The asterisk mark alone, square. */
export function iasMarkSvg({
  size = 100,
  mode = 'onDark',
  color,
  id = 'ias',
  padding = 0,
  background,
  title,
}: LogoSvgOptions & { size?: number } = {}): string {
  const palette = logoPalette(mode, color);
  const box = G.mark.size + 2 * padding;
  return `${svgOpen(size, size, `${num(-padding)} ${num(-padding)} ${num(box)} ${num(box)}`, title)}${backgroundRect(background, -padding, -padding, box, box)}${markInnerSvg(palette, id)}</svg>`;
}

/** "IAS / FLORIDA LLC" without the mark or the bar. */
export function iasWordmarkSvg({
  height = 40,
  mode = 'onDark',
  color,
  id = 'ias',
  padding = 0,
  background,
  title,
}: LogoSvgOptions & { height?: number } = {}): string {
  const palette = logoPalette(mode, color);
  const w = G.text.width + 2 * padding;
  const h = G.lockup.height + 2 * padding;
  const width = (height * w) / h;
  return `${svgOpen(width, height, `${num(G.text.x - padding)} ${num(-padding)} ${num(w)} ${num(h)}`, title)}${backgroundRect(background, G.text.x - padding, -padding, w, h)}${wordmarkInnerSvg(palette, id, false)}</svg>`;
}

/** The full lockup: mark, bar, wordmark. Give `height` or `width`. */
export function iasLogoSvg({
  height,
  width,
  mode = 'onDark',
  color,
  id = 'ias',
  padding = 0,
  background,
  title,
}: LogoSvgOptions & { height?: number; width?: number } = {}): string {
  const palette = logoPalette(mode, color);
  const w = G.lockup.width + 2 * padding;
  const h = G.lockup.height + 2 * padding;
  const outH = height ?? (width !== undefined ? (width * h) / w : h);
  const outW = (outH * w) / h;
  return `${svgOpen(outW, outH, `${num(-padding)} ${num(-padding)} ${num(w)} ${num(h)}`, title)}${backgroundRect(background, -padding, -padding, w, h)}${markInnerSvg(palette, id)}${wordmarkInnerSvg(palette, id)}</svg>`;
}

export interface AppIconOptions {
  size: number;
  /** Tile color; null for a transparent canvas (adaptive-icon foreground). */
  background: string | null;
  /** `square` (iOS, PWA), `rounded`, `circle` or no tile at all. */
  shape?: 'square' | 'rounded' | 'circle';
  /** Corner radius of a rounded tile, as a fraction of its side. Default: iOS-like 22.37 %. */
  radius?: number;
  /** Transparent margin around the tile, as a fraction of `size`. */
  inset?: number;
  /** Mark size as a fraction of `size`. Default 0.56. */
  markScale?: number;
  /** `team`: a small orange "T" badge in the bottom-right corner (IAS Team). */
  badge?: 'team';
  /** Badge side as a fraction of `size`. Default 0.28. */
  badgeScale?: number;
  /** Arm thickness of the mark (of 100). Only for tiny favicons; default: the official 10. */
  arm?: number;
  id?: string;
}

/** App icon tile: the mark centred on navy; optional Team badge. */
export function iasAppIconSvg({
  size,
  background,
  shape = 'square',
  radius = 0.2237,
  inset = 0,
  markScale = 0.56,
  badge,
  badgeScale = 0.28,
  arm,
  id = 'ias',
}: AppIconOptions): string {
  const palette = logoPalette('onDark');
  const tile = size * (1 - 2 * inset);
  const x0 = size * inset;
  let tileSvg = '';
  if (background) {
    const rx = shape === 'circle' ? tile / 2 : shape === 'rounded' ? tile * radius : 0;
    tileSvg = `<rect x="${num(x0)}" y="${num(x0)}" width="${num(tile)}" height="${num(tile)}" rx="${num(rx)}" fill="${background}"/>`;
  }
  const m = size * markScale;
  const mark = `<svg x="${num((size - m) / 2)}" y="${num((size - m) / 2)}" width="${num(m)}" height="${num(m)}" viewBox="0 0 ${G.mark.size} ${G.mark.size}">${markInnerSvg(palette, id, arm)}</svg>`;
  let badgeSvg = '';
  if (badge === 'team') {
    const b = size * badgeScale;
    const edge = shape === 'circle' ? 0.5 + 0.205 : 0.5 + 0.5 - inset - 0.085; // badge centre
    const cx = shape === 'circle' ? size * edge : size * edge - b / 2;
    const bx = cx - b / 2;
    badgeSvg =
      `<rect x="${num(bx)}" y="${num(bx)}" width="${num(b)}" height="${num(b)}" rx="${num(b * 0.26)}" fill="${BRAND_COLORS.orange}"/>` +
      `<svg x="${num(bx)}" y="${num(bx)}" width="${num(b)}" height="${num(b)}" viewBox="0 0 100 100"><path d="${G.badgeT}" fill="#ffffff"/></svg>`;
  }
  return `${svgOpen(size, size, `0 0 ${size} ${size}`)}${tileSvg}${mark}${badgeSvg}</svg>`;
}

/** Splash screen: the mark centred on the brand background. */
export function iasSplashSvg({
  width,
  height,
  background = BRAND_COLORS.navy,
  markScale = 0.2,
  id = 'ias',
}: {
  width: number;
  height: number;
  background?: string;
  markScale?: number;
  id?: string;
}): string {
  const palette = logoPalette('onDark');
  const m = Math.round(Math.min(width, height) * markScale);
  return `${svgOpen(width, height, `0 0 ${width} ${height}`)}<rect width="${width}" height="${height}" fill="${background}"/><svg x="${num((width - m) / 2)}" y="${num((height - m) / 2)}" width="${m}" height="${m}" viewBox="0 0 ${G.mark.size} ${G.mark.size}">${markInnerSvg(palette, id)}</svg></svg>`;
}
