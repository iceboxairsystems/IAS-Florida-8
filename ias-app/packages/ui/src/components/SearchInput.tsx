import { forwardRef, useEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { Search, X } from 'lucide-react';
import { cn } from '../lib/cn';
import { useEvent } from '../lib/hooks';
import { useT } from '../providers/I18nProvider';
import { controlClasses } from './Field';
import { Spinner } from './primitives';

export interface SearchInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'defaultValue' | 'onChange' | 'size'> {
  /** Current text (controlled). */
  value?: string;
  defaultValue?: string;
  /** Every keystroke. */
  onValueChange?: (value: string) => void;
  /** Debounced search callback (fires after `debounceMs` of no typing, and immediately on clear/Enter). */
  onSearch?: (query: string) => void;
  debounceMs?: number;
  loading?: boolean;
  /** Accessible label. Default "Search". */
  label?: string;
  size?: 'sm' | 'md';
}

/** Search box with debounce, clear button, Esc to clear and a loading spinner. */
export const SearchInput = forwardRef<HTMLInputElement, SearchInputProps>(function SearchInput(
  {
    value: valueProp,
    defaultValue = '',
    onValueChange,
    onSearch,
    debounceMs = 300,
    loading,
    label,
    placeholder,
    size = 'md',
    className,
    onKeyDown,
    ...props
  },
  ref,
) {
  const t = useT();
  const [inner, setInner] = useState(defaultValue);
  const value = valueProp ?? inner;
  const timer = useRef<number | undefined>(undefined);
  const search = useEvent((q: string) => onSearch?.(q));

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const update = (next: string, immediate = false) => {
    if (valueProp === undefined) setInner(next);
    onValueChange?.(next);
    window.clearTimeout(timer.current);
    if (immediate || debounceMs <= 0) search(next.trim());
    else timer.current = window.setTimeout(() => search(next.trim()), debounceMs);
  };

  return (
    <div className={cn('relative flex items-center', className)}>
      <Search aria-hidden className="pointer-events-none absolute left-3.5 size-[1.15rem] text-subtle" />
      <input
        ref={ref}
        type="search"
        role="searchbox"
        aria-label={label ?? t('search.label')}
        placeholder={placeholder ?? t('search.placeholder')}
        value={value}
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        onChange={(e) => update(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value) {
            e.preventDefault();
            e.stopPropagation();
            update('', true);
          } else if (e.key === 'Enter') {
            update(value, true);
          }
          onKeyDown?.(e);
        }}
        className={cn(
          controlClasses,
          size === 'md' ? 'h-12' : 'h-10 pointer-coarse:h-11',
          'rounded-pill pr-12 pl-10.5 [&::-webkit-search-cancel-button]:appearance-none',
        )}
        {...props}
      />
      <span className="absolute right-1 flex items-center">
        {loading ? (
          <span className="grid size-10 place-items-center text-subtle">
            <Spinner />
          </span>
        ) : value ? (
          <button
            type="button"
            aria-label={t('search.clear')}
            onClick={() => update('', true)}
            className="grid size-10 place-items-center rounded-full text-subtle transition-colors hover:bg-fg/8 hover:text-fg"
          >
            <X aria-hidden className="size-4" />
          </button>
        ) : null}
      </span>
    </div>
  );
});
