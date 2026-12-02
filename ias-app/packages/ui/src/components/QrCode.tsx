import { useMemo } from 'react';
import { cn } from '../lib/cn';
import { encodeQr, qrPath, type QrEcc } from '../lib/qr';

export interface QrCodeProps {
  /** Text or link to encode. */
  value: string;
  /** Accessible name ("QR code to open this unit"). */
  label: string;
  /** Rendered size in px (any CSS length through `style` works too). */
  size?: number | string;
  /** Error correction: M for screens, H for printed stickers (survives scratches and dirt). */
  ecc?: QrEcc;
  /** Light modules around the code; scanners want 4 (less when the label already has a white margin). */
  quietZone?: number;
  className?: string;
}

/**
 * QR code as crisp SVG. Always dark modules on white (scanners need the
 * contrast), in both themes and on paper.
 */
export function QrCode({ value, label, size = 208, ecc = 'M', quietZone = 4, className }: QrCodeProps) {
  const code = useMemo(() => {
    try {
      return encodeQr(value, ecc);
    } catch {
      return null;
    }
  }, [value, ecc]);
  if (!code) return null;
  const dim = code.size + quietZone * 2;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${dim} ${dim}`}
      width={size}
      height={size}
      shapeRendering="crispEdges"
      className={cn('shrink-0 bg-white', className)}
    >
      <rect width={dim} height={dim} fill="#ffffff" />
      <path d={qrPath(code, quietZone)} fill="#040a12" />
    </svg>
  );
}
