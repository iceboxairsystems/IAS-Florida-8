import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Printer } from 'lucide-react';
import { useT } from '../providers/I18nProvider';
import { cn } from '../lib/cn';
import { readStorage, writeStorage } from '../lib/storage';
import { Button } from './Button';
import { SegmentedControl } from './RadioCards';
import { QrCode } from './QrCode';

/**
 * Equipment QR stickers: a 2 × 2 inch black-and-white label (IAS Florida
 * wordmark, QR code with high error correction, the unit's name, the bilingual
 * call to action and the phone), and a print view for one label per page
 * (label printers) or a letter sheet of 12 (3 × 4 square labels).
 *
 * Sizes are in inches so the print is exact. On screen the preview is zoomed.
 * Never put the customer's name or address on a sticker: it sits outdoors.
 */

export interface QrStickerData {
  /** Stable key (the equipment id). */
  id: string;
  /** The link encoded in the QR code. */
  url: string;
  /** The unit's name ("Upstairs AC") or its type ("Air handler"). */
  title: string;
  /** "Carrier 24ACC636" */
  detail?: string | null;
}

export interface QrStickerProps extends QrStickerData {
  /** Company phone as printed, e.g. "(786) 372-7744". */
  phone: string;
  /** Dashed cut line around the label (letter sheets on plain or sticker paper). */
  cutLine?: boolean;
  className?: string;
}

/** Monochrome IAS mark: the snowflake of the logo, in black, for one-color printing. */
function MonoMark({ size }: { size: string }) {
  const arms = [0, 60, 120, 180, 240, 300];
  return (
    <svg viewBox="0 0 48 48" style={{ width: size, height: size }} aria-hidden className="shrink-0">
      <rect x="1.5" y="1.5" width="45" height="45" rx="12" fill="#000" />
      <g stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill="none">
        {arms.map((deg) => (
          <g key={deg} transform={`rotate(${deg} 24 24)`}>
            <path d="M24 24V11.2" />
            <path d="M20.6 13.4 24 16.2l3.4-2.8" />
          </g>
        ))}
      </g>
      <circle cx="37.5" cy="10.5" r="4.4" fill="#fff" />
      <circle cx="37.5" cy="10.5" r="2.6" fill="#000" />
    </svg>
  );
}

/** One 2 × 2 in sticker. */
export function QrSticker({ url, title, detail, phone, cutLine = false, className }: QrStickerProps) {
  return (
    <article
      className={cn('ias-sticker relative flex flex-col overflow-hidden bg-white text-black', className)}
      style={{
        width: '2in',
        height: '2in',
        padding: '0.085in 0.1in 0.07in',
        boxSizing: 'border-box',
        outline: cutLine ? '0.5pt dashed #9ca3af' : undefined,
        outlineOffset: cutLine ? '-0.5pt' : undefined,
        fontFamily: 'Manrope, system-ui, sans-serif',
        breakInside: 'avoid',
      }}
      aria-label={title}
      data-qr-url={url}
    >
      {/* Plain divs (not header/footer): app print styles may hide page headers. */}
      <div className="flex items-center justify-between" style={{ gap: '0.05in', height: '0.2in' }}>
        <span className="flex min-w-0 items-center" style={{ gap: '0.04in' }}>
          <MonoMark size="0.19in" />
          <span className="font-display leading-none font-semibold whitespace-nowrap" style={{ fontSize: '9pt', letterSpacing: '-0.01em' }}>
            IAS Florida
          </span>
        </span>
        <span className="leading-none font-extrabold whitespace-nowrap tabular-nums" style={{ fontSize: '6.8pt' }}>
          {phone}
        </span>
      </div>
      <div className="flex flex-1 items-center justify-center" style={{ paddingTop: '0.03in' }}>
        <QrCode value={url} label={title} ecc="H" quietZone={2} size="1.2in" />
      </div>
      <div className="text-center" style={{ lineHeight: 1.18 }}>
        <div className="truncate font-extrabold" style={{ fontSize: '6.6pt' }}>
          {detail ? `${title} · ${detail}` : title}
        </div>
        <div className="font-semibold" style={{ fontSize: '5.6pt' }}>
          Scan for service history
        </div>
        <div className="font-semibold" style={{ fontSize: '5.6pt' }}>
          Escanea para ver el historial
        </div>
      </div>
    </article>
  );
}

export type StickerLayout = 'label' | 'sheet';

export interface StickerSheetProps {
  stickers: QrStickerData[];
  phone: string;
  /** `label`: one 2 × 2 in label per page (label printers). `sheet`: 12 per letter page. */
  layout: StickerLayout;
  /** On-screen zoom of the preview (printing is always actual size). */
  zoom?: number;
  className?: string;
}

const PER_SHEET = 12;

/** Print rules for the chosen layout. Everything marked `ias-no-print` is hidden on paper. */
function printCss(layout: StickerLayout): string {
  const page = layout === 'label' ? '@page { size: 2in 2in; margin: 0; }' : '@page { size: letter; margin: 0; }';
  return `${page}
@media print {
  html, body { background: #fff !important; margin: 0 !important; padding: 0 !important; }
  .ias-no-print { display: none !important; }
  .ias-print-frame { padding: 0 !important; margin: 0 !important; max-width: none !important; }
  .ias-print-area { zoom: 1 !important; display: block !important; padding: 0 !important; margin: 0 !important; box-shadow: none !important; background: none !important; }
  .ias-print-page { box-shadow: none !important; margin: 0 !important; break-after: page; }
  .ias-print-page:last-child { break-after: auto; }
  .ias-print-root { background: #fff !important; min-height: 0 !important; }
}`;
}

/**
 * The stickers laid out as they print: one label per page, or letter pages of
 * 3 × 4 labels (0.625 in side margins and gaps, 0.75 in top margin, 0.5 in
 * between rows).
 */
export function StickerSheet({ stickers, phone, layout, zoom = 1, className }: StickerSheetProps) {
  const pages: QrStickerData[][] = [];
  const size = layout === 'label' ? 1 : PER_SHEET;
  for (let i = 0; i < stickers.length; i += size) pages.push(stickers.slice(i, i + size));
  return (
    <div className={cn('ias-print-area flex flex-col items-center gap-6', className)} style={{ zoom }}>
      <style>{printCss(layout)}</style>
      {pages.map((page, index) =>
        layout === 'label' ? (
          <div key={index} className="ias-print-page bg-white shadow-pop" style={{ width: '2in', height: '2in' }}>
            <QrSticker {...page[0]!} phone={phone} />
          </div>
        ) : (
          <div
            key={index}
            className="ias-print-page grid bg-white shadow-pop"
            style={{
              width: '8.5in',
              height: '11in',
              boxSizing: 'border-box',
              padding: '0.75in 0.625in 0',
              gridTemplateColumns: 'repeat(3, 2in)',
              gridAutoRows: '2in',
              columnGap: '0.625in',
              rowGap: '0.5in',
              alignContent: 'start',
            }}
          >
            {page.map((sticker) => (
              <QrSticker key={sticker.id} {...sticker} phone={phone} cutLine />
            ))}
          </div>
        ),
      )}
    </div>
  );
}

const LAYOUT_KEY = 'ias.stickerLayout';
/** Page width in CSS px at 96 dpi. */
const PAGE_PX: Record<StickerLayout, number> = { label: 192, sheet: 816 };

export interface StickerPrintViewProps {
  /** Page title ("QR stickers · Main AC"). */
  title: ReactNode;
  /** Above the title (a back link). */
  back?: ReactNode;
  stickers: QrStickerData[];
  phone: string;
  defaultLayout?: StickerLayout;
}

/**
 * Full-page print view: a toolbar (paper choice, print button) that never
 * prints, and the stickers at actual size. The preview zooms to fit the
 * screen; the print is always 100%.
 */
export function StickerPrintView({ title, back, stickers, phone, defaultLayout = 'label' }: StickerPrintViewProps) {
  const t = useT();
  const [layout, setLayout] = useState<StickerLayout>(() => {
    const saved = readStorage(LAYOUT_KEY);
    return saved === 'label' || saved === 'sheet' ? saved : defaultLayout;
  });
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = frame.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const zoom = width ? Math.min(layout === 'label' ? 1.6 : 1, (width - 8) / PAGE_PX[layout]) : 1;

  return (
    <div className="ias-print-root min-h-dvh bg-bg text-fg">
      <div className="ias-no-print mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 pt-safe pb-2 sm:px-6">
        {back ? <div className="pt-4">{back}</div> : <div className="pt-4" />}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-display text-title leading-tight font-normal">{title}</h1>
            <p className="mt-1 text-sm text-muted">
              {stickers.length === 1 ? t('sticker.countOne') : t('sticker.count', { count: stickers.length })}
            </p>
            {stickers.length === 1 ? (
              <p className="mt-1 text-caption break-all text-subtle">
                {t('sticker.link')}: <span className="font-mono select-all">{stickers[0]!.url}</span>
              </p>
            ) : null}
          </div>
          <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">
            <SegmentedControl<StickerLayout>
              aria-label={t('sticker.paper')}
              value={layout}
              onChange={(value) => {
                setLayout(value);
                writeStorage(LAYOUT_KEY, value);
              }}
              options={[
                { value: 'label', label: t('sticker.layout.label') },
                { value: 'sheet', label: t('sticker.layout.sheet') },
              ]}
              className="flex-1 sm:flex-none"
            />
            <Button iconLeft={<Printer aria-hidden />} onClick={() => window.print()} disabled={!stickers.length} className="flex-1 sm:flex-none">
              {t('sticker.print')}
            </Button>
          </div>
        </div>
        <p className="text-sm text-subtle">{layout === 'label' ? t('sticker.hint.label') : t('sticker.hint.sheet')}</p>
      </div>
      <div ref={frame} className="ias-print-frame mx-auto w-full max-w-5xl px-4 pt-4 pb-12 sm:px-6" aria-label={t('sticker.preview')} role="region">
        <StickerSheet stickers={stickers} phone={phone} layout={layout} zoom={zoom} />
      </div>
    </div>
  );
}
