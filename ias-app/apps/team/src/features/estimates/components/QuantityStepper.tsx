import { useEffect, useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { cn, useFormatters } from '@ias/ui';
import { useEstimatesT } from '../i18n';

/** Parses a typed quantity: positive, at most two decimals ("1.5", "2,25"). */
export function parseQuantity(text: string): number | null {
  const normalized = text.trim().replace(',', '.');
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(normalized)) return null;
  const value = Number(normalized);
  return value > 0 && value <= 99_999 ? value : null;
}

/** − 2 + with big buttons; tap the number to type a decimal (1.5 hours). */
export function QuantityStepper({
  value,
  onChange,
  disabled,
  label,
  className,
}: {
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
  label: string;
  className?: string;
}) {
  const t = useEstimatesT();
  const f = useFormatters();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(String(value));
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) setText(String(value));
  }, [value, editing]);
  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);

  const commit = () => {
    const parsed = parseQuantity(text);
    setEditing(false);
    if (parsed !== null && parsed !== value) onChange(parsed);
    else setText(String(value));
  };

  const btn =
    'grid size-11 shrink-0 place-items-center rounded-pill text-fg transition-colors hover:bg-fg/8 active:scale-95 disabled:pointer-events-none disabled:opacity-35';

  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        'inline-flex h-12 items-center gap-0.5 rounded-pill border border-border-strong/60 bg-surface-1 p-0.5',
        className,
      )}
    >
      <button
        type="button"
        className={btn}
        onClick={() => onChange(Math.max(1, Math.round((value - 1) * 100) / 100))}
        disabled={disabled || value <= 1}
        aria-label={t('estimates.line.less')}
      >
        <Minus aria-hidden className="size-4.5" strokeWidth={2.6} />
      </button>
      {editing ? (
        <input
          ref={input}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') {
              setText(String(value));
              setEditing(false);
            }
          }}
          inputMode="decimal"
          aria-label={t('estimates.line.quantity')}
          className="h-10 w-14 rounded-md bg-surface-2 text-center text-base font-bold tabular-nums outline-none focus:ring-2 focus:ring-focus"
        />
      ) : (
        <button
          type="button"
          onClick={() => setEditing(true)}
          disabled={disabled}
          className="h-10 min-w-10 rounded-md px-1.5 text-center text-base font-bold tabular-nums hover:bg-fg/6 disabled:opacity-100"
          aria-label={t('estimates.line.quantityIs', { value: f.number(value) })}
        >
          {f.number(value)}
        </button>
      )}
      <button
        type="button"
        className={btn}
        onClick={() => onChange(Math.round((value + 1) * 100) / 100)}
        disabled={disabled || value >= 99_999}
        aria-label={t('estimates.line.more')}
      >
        <Plus aria-hidden className="size-4.5" strokeWidth={2.6} />
      </button>
    </div>
  );
}
