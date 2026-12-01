import { useRef } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { addDays, cn, useFormatters } from '@ias/ui';
import { useFieldT } from '../i18n';

export interface DateSwitcherProps {
  /** YYYY-MM-DD (business day). */
  value: string;
  today: string;
  onChange: (date: string) => void;
  className?: string;
}

/** Previous / next day with big arrows, the day's name in the middle and a date picker. */
export function DateSwitcher({ value, today, onChange, className }: DateSwitcherProps) {
  const t = useFieldT();
  const f = useFormatters();
  const picker = useRef<HTMLInputElement>(null);
  const relative =
    value === today
      ? t('field.day.today')
      : value === addDays(today, 1)
        ? t('field.day.tomorrow')
        : value === addDays(today, -1)
          ? t('field.day.yesterday')
          : null;

  const openPicker = () => {
    const input = picker.current;
    if (!input) return;
    try {
      input.showPicker();
    } catch {
      input.focus();
      input.click();
    }
  };

  const arrow =
    'grid size-12 shrink-0 place-items-center rounded-pill text-fg transition-colors hover:bg-fg/7 active:scale-95 focus-visible:outline-2 focus-visible:outline-focus';

  return (
    <div
      className={cn(
        'flex items-center gap-1 rounded-pill border border-border bg-surface-1 p-1 shadow-card',
        className,
      )}
      role="group"
      aria-label={t('field.day.switcher')}
    >
      <button
        type="button"
        className={arrow}
        onClick={() => onChange(addDays(value, -1))}
        aria-label={t('field.day.previous')}
      >
        <ChevronLeft aria-hidden className="size-6" />
      </button>
      <button
        type="button"
        onClick={openPicker}
        className="relative flex h-12 min-w-0 flex-1 items-center justify-center gap-2 rounded-pill px-2 text-center transition-colors hover:bg-fg/5 focus-visible:outline-2 focus-visible:outline-focus"
        aria-label={t('field.day.pick', { date: f.date(value, 'day') })}
      >
        <CalendarDays aria-hidden className="size-4.5 shrink-0 text-primary" />
        <span className="flex min-w-0 flex-col leading-tight">
          <span className="truncate text-[0.9375rem] font-bold text-fg">
            {relative ?? f.date(value, 'weekday')}
          </span>
          {relative ? (
            <span className="truncate text-caption text-muted">{f.date(value, 'weekday')}</span>
          ) : null}
        </span>
        <input
          ref={picker}
          type="date"
          tabIndex={-1}
          aria-hidden
          value={value}
          onChange={(e) => e.target.value && onChange(e.target.value)}
          className="pointer-events-none absolute inset-0 opacity-0"
        />
      </button>
      {value !== today ? (
        <button
          type="button"
          onClick={() => onChange(today)}
          className="h-10 shrink-0 rounded-pill bg-primary/12 px-3.5 text-sm font-bold text-primary transition-colors hover:bg-primary/20"
        >
          {t('field.day.today')}
        </button>
      ) : null}
      <button
        type="button"
        className={arrow}
        onClick={() => onChange(addDays(value, 1))}
        aria-label={t('field.day.next')}
      >
        <ChevronRight aria-hidden className="size-6" />
      </button>
    </div>
  );
}
