import { useId } from 'react';
import { cn } from '../lib/cn';
import { LOGO_GEOMETRY as G, logoPalette, type LogoMode, type LogoPalette } from './ias-logo-svg';

/**
 * The official IAS Florida logo as React components: <IasMark> (the cyan
 * asterisk), <IasWordmark> ("IAS" over "FLORIDA LLC") and <IasLogo> (mark, orange
 * bar, wordmark). Same geometry and colors as the SVG strings in ./ias-logo-svg.ts.
 *
 * Apps normally use <Logo> / <LogoMark> (components/Logo.tsx), which pick the
 * color mode from the theme; these take an explicit `mode`.
 */

export interface IasBrandProps {
  /** `onDark` (default), `onLight` (sol theme, white paper) or `mono`. */
  mode?: LogoMode;
  /** Ink for `mode: 'mono'`. Default black. */
  color?: string;
  className?: string;
  /** Accessible name. Without it the graphic is decorative (aria-hidden). */
  title?: string;
}

function Gradient({
  id,
  from,
  to,
  y1,
  y2,
}: {
  id: string;
  from: string;
  to: string;
  y1: number;
  y2: number;
}) {
  if (from === to) return null;
  return (
    <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" y1={y1} x2="0" y2={y2}>
      <stop offset="0" stopColor={from} />
      <stop offset="1" stopColor={to} />
    </linearGradient>
  );
}

const fillOf = (id: string, from: string, to: string) => (from === to ? from : `url(#${id})`);

function a11y(title?: string) {
  return title ? { role: 'img' as const, 'aria-label': title } : { 'aria-hidden': true as const };
}

function MarkPaths({ palette, id }: { palette: LogoPalette; id: string }) {
  return (
    <>
      <defs>
        <Gradient
          id={`${id}-mark`}
          from={palette.markTop}
          to={palette.markBottom}
          y1={0}
          y2={G.mark.size}
        />
      </defs>
      <path d={G.mark.path} fill={fillOf(`${id}-mark`, palette.markTop, palette.markBottom)} />
    </>
  );
}

/** Manrope's cap height is 0.72 em: font size that gives the "FLORIDA LLC" cap height. */
const TAGLINE_FONT_SIZE = (G.florida.baseline - G.florida.top) / 0.72;
export const DEFAULT_TAGLINE = 'FLORIDA LLC';

function WordmarkPaths({
  palette,
  id,
  tagline = DEFAULT_TAGLINE,
  bar,
}: {
  palette: LogoPalette;
  id: string;
  tagline?: string;
  bar: boolean;
}) {
  const ias = fillOf(`${id}-ias`, palette.iasTop, palette.iasBottom);
  return (
    <>
      <defs>
        <Gradient
          id={`${id}-ias`}
          from={palette.iasTop}
          to={palette.iasBottom}
          y1={G.ias.top}
          y2={G.ias.baseline}
        />
      </defs>
      {bar ? (
        <rect
          x={G.bar.x}
          y={G.bar.y}
          width={G.bar.width}
          height={G.bar.height}
          fill={palette.accent}
        />
      ) : null}
      <path
        d={G.ias.path}
        fill={ias}
        stroke={ias}
        strokeWidth={G.ias.strokeWidth}
        strokeLinejoin="round"
      />
      {tagline === DEFAULT_TAGLINE ? (
        <path
          d={G.florida.path}
          fill={palette.accent}
          stroke={palette.accent}
          strokeWidth={G.florida.strokeWidth}
          strokeLinejoin="round"
        />
      ) : (
        // A custom second line can't be pre-outlined: live text in the brand font, same cap height and tracking.
        <text
          x={G.text.x}
          y={G.florida.baseline}
          fill={palette.accent}
          fontFamily="'Manrope Variable', Manrope, ui-sans-serif, system-ui, sans-serif"
          fontWeight={700}
          fontSize={TAGLINE_FONT_SIZE}
          letterSpacing="0.3em"
        >
          {tagline}
        </text>
      )}
    </>
  );
}

export interface IasMarkProps extends IasBrandProps {
  /** Rendered size in px (square). Default 40. */
  size?: number;
}

/** The cyan eight-arm asterisk. */
export function IasMark({ size = 40, mode = 'onDark', color, className, title }: IasMarkProps) {
  const id = useId().replace(/:/g, '');
  const palette = logoPalette(mode, color);
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${G.mark.size} ${G.mark.size}`}
      className={cn('shrink-0', className)}
      {...a11y(title)}
    >
      {title ? <title>{title}</title> : null}
      <MarkPaths palette={palette} id={id} />
    </svg>
  );
}

export interface IasWordmarkProps extends IasBrandProps {
  /** Rendered height in px (the height of the full lockup; the text is ~86 % of it). Default 40. */
  height?: number;
  /** Second line. Default "FLORIDA LLC" (outlined); anything else renders as live text. */
  tagline?: string;
}

/** "IAS" over "FLORIDA LLC", without the mark. */
export function IasWordmark({
  height = 40,
  mode = 'onDark',
  color,
  tagline,
  className,
  title,
}: IasWordmarkProps) {
  const id = useId().replace(/:/g, '');
  const palette = logoPalette(mode, color);
  const width = (height * G.text.width) / G.lockup.height;
  return (
    <svg
      width={width}
      height={height}
      viewBox={`${G.text.x} 0 ${G.text.width} ${G.lockup.height}`}
      overflow="visible"
      className={cn('shrink-0', className)}
      {...a11y(title)}
    >
      {title ? <title>{title}</title> : null}
      <WordmarkPaths palette={palette} id={id} tagline={tagline} bar={false} />
    </svg>
  );
}

export type IasLogoProps = IasWordmarkProps;

/** The full lockup: mark, orange bar, wordmark. Width is ≈ 3.5 × height. */
export function IasLogo({
  height = 40,
  mode = 'onDark',
  color,
  tagline,
  className,
  title,
}: IasLogoProps) {
  const id = useId().replace(/:/g, '');
  const palette = logoPalette(mode, color);
  const width = (height * G.lockup.width) / G.lockup.height;
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${G.lockup.width} ${G.lockup.height}`}
      overflow="visible"
      className={cn('shrink-0', className)}
      {...a11y(title)}
    >
      {title ? <title>{title}</title> : null}
      <MarkPaths palette={palette} id={id} />
      <WordmarkPaths palette={palette} id={id} tagline={tagline} bar />
    </svg>
  );
}
