import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useRef, useState, type ReactNode } from 'react';
import SignaturePadLib, { type PointGroup } from 'signature_pad';
import { Eraser, Undo2 } from 'lucide-react';
import { cn } from '../lib/cn';
import { useEvent } from '../lib/hooks';
import { useT } from '../providers/I18nProvider';
import { Button } from './Button';

export interface SignaturePadHandle {
  clear: () => void;
  undo: () => void;
  isEmpty: () => boolean;
  /** PNG data URL (white background), or null when empty. */
  toDataURL: () => string | null;
  /** Raw strokes, to restore later with fromData. */
  toData: () => PointGroup[];
  fromData: (data: PointGroup[]) => void;
}

export interface SignaturePadProps {
  label?: ReactNode;
  hint?: ReactNode;
  /** Name printed under the line ("Maria Lopez"). */
  signerName?: ReactNode;
  /** Fires after every stroke, undo and clear: PNG data URL or null when empty. */
  onChange?: (dataUrl: string | null) => void;
  /** Pad height in px. Default 220 (comfortable for a finger on a phone). */
  height?: number;
  disabled?: boolean;
  error?: ReactNode;
  className?: string;
}

/**
 * Signature capture (signature_pad). Always a light "paper" with dark ink, in every theme,
 * so the saved PNG reads well on printed estimates. High-DPI and resize-safe (strokes are kept
 * and rescaled on rotation).
 */
export const SignaturePad = forwardRef<SignaturePadHandle, SignaturePadProps>(function SignaturePad(
  { label, hint, signerName, onChange, height = 220, disabled, error, className },
  ref,
) {
  const t = useT();
  const id = useId();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const padRef = useRef<SignaturePadLib | null>(null);
  const sizeRef = useRef({ width: 0, height: 0 });
  const [empty, setEmpty] = useState(true);
  const emit = useEvent((pad: SignaturePadLib) => {
    const isEmpty = pad.isEmpty();
    setEmpty(isEmpty);
    onChange?.(isEmpty ? null : pad.toDataURL('image/png'));
  });

  const resize = useCallback(() => {
    const canvas = canvasRef.current;
    const pad = padRef.current;
    if (!canvas || !pad) return;
    const ratio = Math.max(window.devicePixelRatio || 1, 1);
    const width = canvas.offsetWidth;
    const h = canvas.offsetHeight;
    if (!width || !h) return;
    const prev = sizeRef.current;
    if (prev.width === width && prev.height === h && canvas.width === Math.round(width * ratio)) return;
    const data = pad.toData();
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(h * ratio);
    canvas.getContext('2d')?.scale(ratio, ratio);
    pad.clear();
    if (data.length && prev.width && prev.height) {
      const scale = Math.min(width / prev.width, h / prev.height);
      pad.fromData(
        data.map((group) => ({
          ...group,
          minWidth: group.minWidth * scale,
          maxWidth: group.maxWidth * scale,
          points: group.points.map((p) => ({ ...p, x: p.x * scale, y: p.y * scale })),
        })),
      );
    }
    sizeRef.current = { width, height: h };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !canvas.getContext) return;
    let pad: SignaturePadLib;
    try {
      pad = new SignaturePadLib(canvas, {
        penColor: '#0a1929',
        backgroundColor: 'rgb(255,255,255)',
        minWidth: 0.9,
        maxWidth: 2.8,
        velocityFilterWeight: 0.65,
        throttle: 12,
      });
    } catch {
      return; /* no canvas support (tests / very old browsers) */
    }
    padRef.current = pad;
    const onEnd = () => emit(pad);
    pad.addEventListener('endStroke', onEnd);
    resize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => resize()) : null;
    if (ro && wrapperRef.current) ro.observe(wrapperRef.current);
    window.addEventListener('resize', resize);
    return () => {
      pad.removeEventListener('endStroke', onEnd);
      pad.off();
      ro?.disconnect();
      window.removeEventListener('resize', resize);
      padRef.current = null;
    };
  }, [resize, emit]);

  useEffect(() => {
    const pad = padRef.current;
    if (!pad) return;
    if (disabled) pad.off();
    else pad.on();
  }, [disabled]);

  const clear = useCallback(() => {
    const pad = padRef.current;
    if (!pad) return;
    pad.clear();
    emit(pad);
  }, [emit]);

  const undo = useCallback(() => {
    const pad = padRef.current;
    if (!pad) return;
    const data = pad.toData();
    data.pop();
    pad.clear();
    pad.fromData(data);
    emit(pad);
  }, [emit]);

  useImperativeHandle(
    ref,
    () => ({
      clear,
      undo,
      isEmpty: () => padRef.current?.isEmpty() ?? true,
      toDataURL: () => (padRef.current && !padRef.current.isEmpty() ? padRef.current.toDataURL('image/png') : null),
      toData: () => padRef.current?.toData() ?? [],
      fromData: (data) => {
        padRef.current?.fromData(data);
        if (padRef.current) emit(padRef.current);
      },
    }),
    [clear, undo, emit],
  );

  const hintId = `${id}-hint`;

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <div className="flex items-end justify-between gap-3">
        <div className="flex flex-col">
          <span id={`${id}-label`} className="text-sm font-semibold text-fg">
            {label ?? t('signature.label')}
          </span>
          <span id={hintId} className="text-caption text-subtle">
            {hint ?? t('signature.hint')}
          </span>
        </div>
        <div className="flex gap-1.5">
          <Button size="sm" variant="ghost" onClick={undo} disabled={empty || disabled} iconLeft={<Undo2 aria-hidden />}>
            {t('signature.undo')}
          </Button>
          <Button size="sm" variant="ghost" onClick={clear} disabled={empty || disabled} iconLeft={<Eraser aria-hidden />}>
            {t('signature.clear')}
          </Button>
        </div>
      </div>
      <div
        ref={wrapperRef}
        className={cn(
          'relative overflow-hidden rounded-xl border-2 bg-white shadow-[inset_0_2px_8px_rgb(10_25_41/0.06)] transition-[border-color,box-shadow]',
          error ? 'border-danger' : empty ? 'border-dashed border-[#94a3b8]' : 'border-solid border-[#0ea5e9]',
          'focus-within:ring-4 focus-within:ring-focus/25',
          disabled && 'opacity-60',
        )}
        style={{ height }}
      >
        <canvas
          ref={canvasRef}
          role="img"
          aria-describedby={hintId}
          aria-label={t('signature.area')}
          className="absolute inset-0 size-full touch-none"
          style={{ cursor: disabled ? 'not-allowed' : 'crosshair' }}
        />
        {/* Signature line, "X" and the signer's name: DOM overlay, never part of the PNG. */}
        <div aria-hidden className="pointer-events-none absolute inset-x-6 bottom-12 flex items-end gap-2 sm:inset-x-10">
          <span className="font-display text-2xl leading-none text-[#94a3b8]">×</span>
          <span className="mb-1 h-px flex-1 bg-[#94a3b8]" />
        </div>
        <div aria-hidden className="pointer-events-none absolute inset-x-6 bottom-4 flex justify-between text-[0.75rem] font-medium text-[#475569] sm:inset-x-10">
          <span>{signerName}</span>
          {empty ? <span className="tracking-wide text-[#64748b] uppercase">{t('signature.signHere')}</span> : null}
        </div>
      </div>
      <span className="visually-hidden" aria-live="polite">
        {empty ? t('signature.empty') : t('signature.signed')}
      </span>
      {error ? <p className="text-caption font-medium text-danger">{error}</p> : null}
    </div>
  );
});
