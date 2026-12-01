import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { Check, ChevronsUpDown, Plus, Search, X } from 'lucide-react';
import { cn } from '../lib/cn';
import { useEvent } from '../lib/hooks';
import { useT } from '../providers/I18nProvider';
import { controlClasses, Field, useFieldIds } from './Field';
import { Spinner, VisuallyHidden } from './primitives';

export interface ComboboxProps<T> {
  label: ReactNode;
  hideLabel?: boolean;
  hint?: ReactNode;
  error?: ReactNode;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  /** Selected item. */
  value: T | null;
  onChange: (value: T | null) => void;
  /** Async search (customers, price list…). Receives an AbortSignal; stale answers are ignored. */
  loadOptions?: (query: string, context: { signal: AbortSignal }) => Promise<T[]>;
  /** Static options, filtered on the client (accent- and case-insensitive). */
  options?: T[];
  getOptionLabel: (option: T) => string;
  getOptionKey: (option: T) => string;
  /** Second line under the label (address, price…). */
  getOptionDescription?: (option: T) => ReactNode;
  /** Fully custom option content. */
  renderOption?: (option: T, state: { active: boolean; selected: boolean }) => ReactNode;
  filterOptions?: (options: T[], query: string) => T[];
  /** Debounce for loadOptions, ms. Default 250. */
  debounceMs?: number;
  /** Characters needed before searching. Default 0 (shows initial results on open). */
  minChars?: number;
  /** Adds a "Create “query”" option at the end (e.g. new customer). */
  onCreate?: (query: string) => void;
  createLabel?: (query: string) => string;
  leading?: ReactNode;
  id?: string;
  name?: string;
  className?: string;
  inputRef?: Ref<HTMLInputElement>;
}

type Status = 'idle' | 'loading' | 'ready' | 'error';

export function normalizeSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Searchable select (WAI-ARIA combobox with list autocomplete).
 * Keyboard: ↓/↑ move, Enter selects, Esc closes (then clears), Tab leaves.
 */
export function Combobox<T>({
  label,
  hideLabel,
  hint,
  error,
  placeholder,
  required,
  disabled,
  value,
  onChange,
  loadOptions,
  options,
  getOptionLabel,
  getOptionKey,
  getOptionDescription,
  renderOption,
  filterOptions,
  debounceMs = 250,
  minChars = 0,
  onCreate,
  createLabel,
  leading,
  id,
  name,
  className,
  inputRef,
}: ComboboxProps<T>) {
  const t = useT();
  const ids = useFieldIds(id, hint, error);
  const listId = `${ids.inputId}-listbox`;
  const optionId = (index: number) => `${ids.inputId}-option-${index}`;
  const auto = useId();
  const listRef = useRef<HTMLUListElement>(null);

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const [asyncItems, setAsyncItems] = useState<T[]>([]);
  const [status, setStatus] = useState<Status>('idle');

  const searchQuery = editing ? query.trim() : '';
  const load = useEvent((q: string, signal: AbortSignal) => loadOptions?.(q, { signal }) ?? Promise.resolve([]));
  const isAsync = Boolean(loadOptions);

  const staticItems = useMemo(() => {
    if (isAsync || !options) return [];
    if (filterOptions) return filterOptions(options, searchQuery);
    const q = normalizeSearch(searchQuery);
    return q ? options.filter((o) => normalizeSearch(getOptionLabel(o)).includes(q)) : options;
  }, [isAsync, options, filterOptions, searchQuery, getOptionLabel]);

  useEffect(() => {
    if (!isAsync || !open) return;
    if (searchQuery.length < minChars) {
      setAsyncItems([]);
      setStatus('idle');
      return;
    }
    const controller = new AbortController();
    setStatus('loading');
    const timer = window.setTimeout(() => {
      load(searchQuery, controller.signal).then(
        (result) => {
          if (controller.signal.aborted) return;
          setAsyncItems(result);
          setStatus('ready');
        },
        () => {
          if (!controller.signal.aborted) setStatus('error');
        },
      );
    }, debounceMs);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [isAsync, open, searchQuery, minChars, debounceMs, load]);

  const items = isAsync ? asyncItems : staticItems;
  const showCreate = Boolean(onCreate) && editing && query.trim().length > 0;
  const total = items.length + (showCreate ? 1 : 0);
  const effectiveStatus: Status = isAsync ? status : 'ready';

  /* Highlight the first result whenever the result list changes. Done during render (not in an
     effect) so Enter right after results appear always picks the highlighted one. */
  const [seen, setSeen] = useState({ items, open, showCreate });
  if (seen.items !== items || seen.open !== open || seen.showCreate !== showCreate) {
    setSeen({ items, open, showCreate });
    setActive(open && (items.length > 0 || showCreate) ? 0 : -1);
  }

  /* Keep the active option visible. */
  useEffect(() => {
    if (active < 0 || !open) return;
    const el = document.getElementById(optionId(active));
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, open]);

  const close = () => {
    setOpen(false);
    setEditing(false);
    setQuery('');
  };

  const select = (index: number) => {
    if (index < items.length) {
      const item = items[index];
      if (item !== undefined) onChange(item);
      close();
    } else if (showCreate) {
      const q = query.trim();
      close();
      onCreate?.(q);
    }
  };

  const inputText = editing ? query : value ? getOptionLabel(value) : '';
  const selectedKey = value ? getOptionKey(value) : null;

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (!open) setOpen(true);
        else if (total > 0) setActive((i) => (i + 1) % total);
        break;
      case 'ArrowUp':
        event.preventDefault();
        if (!open) setOpen(true);
        else if (total > 0) setActive((i) => (i <= 0 ? total - 1 : i - 1));
        break;
      case 'Home':
        if (open && total > 0) {
          event.preventDefault();
          setActive(0);
        }
        break;
      case 'End':
        if (open && total > 0) {
          event.preventDefault();
          setActive(total - 1);
        }
        break;
      case 'Enter':
        if (open && active >= 0) {
          event.preventDefault();
          select(active);
        }
        break;
      case 'Escape':
        if (open) {
          event.preventDefault();
          event.stopPropagation();
          close();
        } else if (value || query) {
          event.preventDefault();
          event.stopPropagation();
          setQuery('');
          onChange(null);
        }
        break;
      case 'Tab':
        if (open) close();
        break;
      default:
        break;
    }
  };

  const message = (() => {
    if (effectiveStatus === 'loading' && items.length === 0) return null;
    if (effectiveStatus === 'error') return t('combobox.error');
    if (isAsync && searchQuery.length < minChars) return t('combobox.typeToSearch');
    if (items.length === 0 && !showCreate) return searchQuery ? t('combobox.noResults', { query: searchQuery }) : t('combobox.typeToSearch');
    return null;
  })();

  return (
    <Field label={label} hideLabel={hideLabel} hint={hint} error={error} required={required} ids={ids} className={className}>
      <div className="relative">
        <div className="relative flex items-center">
          <span className="pointer-events-none absolute left-3.5 flex items-center text-subtle [&_svg]:size-[1.15rem]">
            {leading ?? <Search aria-hidden />}
          </span>
          <input
            ref={inputRef}
            id={ids.inputId}
            name={name}
            type="text"
            role="combobox"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={listId}
            aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
            aria-invalid={error ? true : undefined}
            aria-describedby={ids.describedBy}
            aria-required={required || undefined}
            disabled={disabled}
            placeholder={placeholder ?? t('search.placeholder')}
            value={inputText}
            onChange={(e) => {
              setEditing(true);
              setQuery(e.target.value);
              setOpen(true);
            }}
            onKeyDown={onKeyDown}
            onClick={() => !open && setOpen(true)}
            onBlur={() => close()}
            className={cn(controlClasses, 'h-12 pr-20 pl-10.5', open && 'border-focus ring-4 ring-focus/20')}
          />
          <span className="absolute right-1 flex items-center">
            {effectiveStatus === 'loading' && open ? (
              <span className="grid size-10 place-items-center text-subtle">
                <Spinner />
              </span>
            ) : null}
            {(value || query) && !disabled ? (
              <button
                type="button"
                tabIndex={-1}
                aria-label={t('ui.clear')}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setQuery('');
                  setEditing(false);
                  onChange(null);
                }}
                className="grid size-10 place-items-center rounded-full text-subtle hover:bg-fg/8 hover:text-fg"
              >
                <X aria-hidden className="size-4" />
              </button>
            ) : (
              <ChevronsUpDown aria-hidden className="mr-3 size-4 text-subtle" />
            )}
          </span>
        </div>

        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label={typeof label === 'string' ? label : undefined}
          hidden={!open}
          className="absolute inset-x-0 top-[calc(100%+6px)] z-50 max-h-80 overflow-y-auto overscroll-contain rounded-lg border border-border bg-surface-2 p-1.5 shadow-pop"
        >
          {open && effectiveStatus === 'loading' && items.length === 0 ? (
            <li className="flex items-center gap-2 px-3 py-3 text-sm text-muted" aria-hidden>
              <Spinner /> {t('ui.loading')}
            </li>
          ) : null}
          {open &&
            items.map((item, index) => {
              const key = getOptionKey(item);
              const isActive = index === active;
              const isSelected = key === selectedKey;
              return (
                <li
                  key={key}
                  id={optionId(index)}
                  role="option"
                  aria-selected={isActive}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseMove={() => active !== index && setActive(index)}
                  onClick={() => select(index)}
                  className={cn(
                    'flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-3 py-2 transition-colors',
                    isActive ? 'bg-primary/14 text-fg' : 'text-fg',
                  )}
                >
                  {renderOption ? (
                    renderOption(item, { active: isActive, selected: isSelected })
                  ) : (
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[0.9375rem] font-medium">{getOptionLabel(item)}</span>
                      {getOptionDescription ? (
                        <span className="truncate text-caption text-muted">{getOptionDescription(item)}</span>
                      ) : null}
                    </span>
                  )}
                  {isSelected ? <Check aria-hidden className="size-4 shrink-0 text-primary" strokeWidth={2.6} /> : null}
                </li>
              );
            })}
          {open && showCreate ? (
            <li
              id={optionId(items.length)}
              role="option"
              aria-selected={active === items.length}
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => setActive(items.length)}
              onClick={() => select(items.length)}
              className={cn(
                'mt-1 flex min-h-11 cursor-pointer items-center gap-3 rounded-md border-t border-border px-3 py-2 font-semibold text-primary',
                active === items.length && 'bg-primary/14',
              )}
            >
              <Plus aria-hidden className="size-4" />
              {createLabel ? createLabel(query.trim()) : t('combobox.create', { query: query.trim() })}
            </li>
          ) : null}
          {open && message ? (
            <li className="px-3 py-3 text-sm text-muted" aria-hidden>
              {message}
            </li>
          ) : null}
        </ul>
        <VisuallyHidden aria-live="polite" id={`${auto}-live`}>
          {open && effectiveStatus === 'ready' ? (message ?? t('combobox.results', { count: items.length })) : ''}
        </VisuallyHidden>
      </div>
    </Field>
  );
}
