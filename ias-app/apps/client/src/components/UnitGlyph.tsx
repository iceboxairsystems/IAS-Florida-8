import type { CSSProperties } from 'react';
import type { EquipmentType } from '@ias/shared';
import { cn } from '@ias/ui';
import { LAMP, type Model3dConditionKey } from '../model3d/model3d';

/** The handful of silhouettes a customer recognizes. */
export type GlyphKind = 'outdoor' | 'handler' | 'minisplit' | 'thermostat' | 'rooftop' | 'air';

export function glyphKindFor(type: EquipmentType): GlyphKind {
  switch (type) {
    case 'condenser':
    case 'heat_pump':
    case 'split_system':
      return 'outdoor';
    case 'air_handler':
    case 'furnace':
    case 'fan_coil':
    case 'ahu':
      return 'handler';
    case 'mini_split':
      return 'minisplit';
    case 'thermostat':
      return 'thermostat';
    case 'air_quality':
      return 'air';
    case 'package_unit':
    case 'chiller':
    case 'cooling_tower':
    case 'other':
      return 'rooftop';
  }
}

export interface UnitGlyphProps {
  type: EquipmentType;
  /** Condition from the newest shared finding; colors match the 3D building model. */
  condition?: Model3dConditionKey;
  /** Width in px (height follows). Default 28. */
  size?: number;
  className?: string;
  title?: string;
}

/* Isometric faces share these shades of the condition color. */
const faceStyle = (base: string): CSSProperties =>
  ({
    '--u': base,
    '--u-top': `color-mix(in oklab, ${base} 62%, white)`,
    '--u-side': `color-mix(in oklab, ${base} 78%, black)`,
    '--u-ink': `color-mix(in oklab, ${base} 45%, black)`,
  }) as CSSProperties;

const EDGE = 'rgb(255 255 255 / 0.7)';

/**
 * A small isometric drawing of a unit, colored like its box in the 3D model:
 * green good, amber watch, red repair, grey not checked yet.
 */
export function UnitGlyph({ type, condition = '', size = 28, className, title }: UnitGlyphProps) {
  const kind = glyphKindFor(type);
  const base = LAMP[condition] ?? LAMP[''] ?? '#94a3b8';
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      className={cn('shrink-0 overflow-visible', className)}
      style={faceStyle(base)}
    >
      <g stroke={EDGE} strokeWidth="0.9" strokeLinejoin="round">
        {kind === 'outdoor' ? <Outdoor /> : null}
        {kind === 'handler' ? <Handler /> : null}
        {kind === 'minisplit' ? <MiniSplit /> : null}
        {kind === 'thermostat' ? <Thermostat /> : null}
        {kind === 'rooftop' ? <Rooftop /> : null}
        {kind === 'air' ? <AirLamp /> : null}
      </g>
    </svg>
  );
}

/* Cube helper: top rhombus, left face, right face. (x,y) is the top-front corner. */
function Box({ x, y, w, d, h }: { x: number; y: number; w: number; d: number; h: number }) {
  // Isometric-ish projection: width goes down-right, depth goes down-left.
  const tl = [x - d, y - d * 0.5];
  const tr = [x + w, y - w * 0.5];
  const tb = [x + w - d, y - w * 0.5 - d * 0.5];
  return (
    <>
      <polygon points={`${x},${y} ${tr[0]},${tr[1]} ${tb[0]},${tb[1]} ${tl[0]},${tl[1]}`} fill="var(--u-top)" />
      <polygon points={`${tl[0]},${tl[1]} ${x},${y} ${x},${y + h} ${tl[0]},${tl[1]! + h}`} fill="var(--u)" />
      <polygon points={`${x},${y} ${tr[0]},${tr[1]} ${tr[0]},${tr[1]! + h} ${x},${y + h}`} fill="var(--u-side)" />
    </>
  );
}

function Outdoor() {
  return (
    <>
      <Box x={14} y={13} w={13} d={9} h={12} />
      {/* fan grille on top */}
      <ellipse cx="17" cy="9.2" rx="5" ry="2.6" fill="var(--u-ink)" stroke="none" opacity="0.7" />
      <ellipse cx="17" cy="9.2" rx="3.2" ry="1.6" fill="none" stroke={EDGE} strokeWidth="0.7" />
      <circle cx="17" cy="9.2" r="0.8" fill={EDGE} stroke="none" />
      {/* louvers */}
      {[16, 18.5, 21].map((yy) => (
        <line key={yy} x1="15" y1={yy + 0.5} x2="26" y2={yy - 5} stroke="rgb(255 255 255 / 0.35)" strokeWidth="0.7" />
      ))}
    </>
  );
}

function Handler() {
  return (
    <>
      <Box x={13} y={8} w={10} d={8} h={19} />
      {/* filter slot and door seam */}
      <line x1="13.6" y1="14" x2="22.4" y2="9.6" stroke="rgb(255 255 255 / 0.4)" strokeWidth="0.7" />
      <rect x="6.5" y="12" width="5.5" height="2.2" rx="0.6" fill="var(--u-ink)" stroke="none" opacity="0.8" transform="skewY(26)" />
    </>
  );
}

function MiniSplit() {
  return (
    <>
      <Box x={12} y={14} w={17} d={5} h={7} />
      {/* air vane */}
      <line x1="12.6" y1="19" x2="28.4" y2="11" stroke="rgb(255 255 255 / 0.45)" strokeWidth="0.8" />
      <circle cx="26.5" cy="16.2" r="0.7" fill={EDGE} stroke="none" />
    </>
  );
}

function Thermostat() {
  return (
    <>
      <circle cx="16" cy="16" r="11" fill="var(--u-top)" />
      <circle cx="16" cy="16" r="7.5" fill="var(--u-ink)" stroke="none" opacity="0.85" />
      <circle cx="16" cy="16" r="7.5" fill="none" />
      <line x1="16" y1="16" x2="20.5" y2="11.5" stroke={EDGE} strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="16" cy="16" r="1.1" fill={EDGE} stroke="none" />
    </>
  );
}

function Rooftop() {
  return (
    <>
      <Box x={13} y={16} w={16} d={9} h={8} />
      {[10, 17].map((cx) => (
        <g key={cx}>
          <ellipse cx={cx + 5} cy={cx === 10 ? 11.2 : 9} rx="3.2" ry="1.7" fill="var(--u-ink)" stroke="none" opacity="0.7" />
          <ellipse cx={cx + 5} cy={cx === 10 ? 11.2 : 9} rx="1.9" ry="1" fill="none" stroke={EDGE} strokeWidth="0.6" />
        </g>
      ))}
    </>
  );
}

function AirLamp() {
  return (
    <>
      <Box x={13} y={7} w={5} d={4} h={19} />
      <rect x="10" y="9" width="2.4" height="15" rx="1.2" fill="var(--u-top)" stroke="none" opacity="0.9" />
      <rect x="7" y="7" width="8.4" height="19" rx="4" fill="var(--u)" stroke="none" opacity="0.18" />
    </>
  );
}
