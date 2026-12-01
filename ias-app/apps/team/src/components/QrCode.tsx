import { useMemo } from 'react';
import { encodeQr, qrPath } from '../lib/qr';

/** QR code as crisp SVG. Always dark modules on white (scanners need the contrast), in both themes. */
export function QrCode({ value, label, size = 208 }: { value: string; label: string; size?: number }) {
  const code = useMemo(() => {
    try {
      return encodeQr(value, 'M');
    } catch {
      return null;
    }
  }, [value]);
  if (!code) return null;
  const quiet = 4;
  const dim = code.size + quiet * 2;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${dim} ${dim}`}
      width={size}
      height={size}
      shapeRendering="crispEdges"
      className="rounded-lg bg-white shadow-card"
    >
      <rect width={dim} height={dim} fill="#ffffff" />
      <path d={qrPath(code, quiet)} fill="#040a12" />
    </svg>
  );
}
