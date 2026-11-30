import { useMemo, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronRight, ChevronsUpDown } from 'lucide-react';
import { cn } from '../lib/cn';
import { useControllableState } from '../lib/hooks';
import { useI18n } from '../providers/I18nProvider';
import { Skeleton } from './Skeleton';

export type SortDirection = 'asc' | 'desc';
export interface SortState {
  columnId: string;
  direction: SortDirection;
}

export interface DataTableColumn<T> {
  id: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  /** Enables sorting by this column. */
  sortValue?: (row: T) => string | number | Date | null | undefined;
  align?: 'left' | 'right' | 'center';
  /** CSS width, e.g. "140px" or "20%". */
  width?: string;
  /**
   * Role in the phone card layout:
   * title (bold, first line) · subtitle (under the title) · meta (top-right, e.g. status or amount)
   * · field (label: value grid, default) · hidden.
   */
  mobile?: 'title' | 'subtitle' | 'meta' | 'field' | 'hidden';
  /** Allow the cell text to wrap (cells don't wrap by default). */
  wrap?: boolean;
  className?: string;
}

export interface DataTableProps<T> {
  columns: DataTableColumn<T>[];
  rows: T[];
  getRowKey: (row: T) => string;
  /** Makes rows clickable (the title cell becomes a button stretched over the row). */
  onRowClick?: (row: T) => void;
  /** Accessible table name (visually hidden). */
  caption: string;
  sort?: SortState | null;
  defaultSort?: SortState | null;
  onSortChange?: (sort: SortState | null) => void;
  /** Sort on the client with sortValue (default). Set false when the server sorts. */
  clientSort?: boolean;
  loading?: boolean;
  skeletonRows?: number;
  /** Shown when there are no rows (EmptyState). */
  empty?: ReactNode;
  selectedKey?: string | null;
  /** Below this breakpoint rows render as cards. Default "md" (768px). */
  cardsBelow?: 'sm' | 'md' | 'lg';
  className?: string;
}

const alignClass = { left: 'text-left', right: 'text-right', center: 'text-center' };
const tableShow = { sm: 'hidden sm:block', md: 'hidden md:block', lg: 'hidden lg:block' };
const cardsShow = { sm: 'sm:hidden', md: 'md:hidden', lg: 'lg:hidden' };

function compare(a: unknown, b: unknown, locale: string): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), locale, { numeric: true, sensitivity: 'base' });
}

/** Sortable table on desktop that turns into tappable cards on phones. */
export function DataTable<T>({
  columns,
  rows,
  getRowKey,
  onRowClick,
  caption,
  sort: sortProp,
  defaultSort = null,
  onSortChange,
  clientSort = true,
  loading,
  skeletonRows = 5,
  empty,
  selectedKey,
  cardsBelow = 'md',
  className,
}: DataTableProps<T>) {
  const { t, locale } = useI18n();
  const [sort, setSort] = useControllableState<SortState | null>(sortProp, defaultSort, onSortChange);

  const sorted = useMemo(() => {
    if (!sort || !clientSort) return rows;
    const column = columns.find((c) => c.id === sort.columnId);
    if (!column?.sortValue) return rows;
    const get = column.sortValue;
    const factor = sort.direction === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const va = get(a);
      const vb = get(b);
      if (va == null || vb == null) return compare(va, vb, locale);
      return factor * compare(va, vb, locale);
    });
  }, [rows, sort, clientSort, columns, locale]);

  const titleColumn = columns.find((c) => c.mobile === 'title') ?? columns[0];
  const toggleSort = (columnId: string) => {
    if (sort?.columnId !== columnId) setSort({ columnId, direction: 'asc' });
    else if (sort.direction === 'asc') setSort({ columnId, direction: 'desc' });
    else setSort(null);
  };

  if (!loading && rows.length === 0 && empty) return <div className={className}>{empty}</div>;

  const skeleton = Array.from({ length: skeletonRows }, (_, i) => i);

  return (
    <div className={className}>
      {/* ───────── Table (tablet / desktop) ───────── */}
      <div className={cn(tableShow[cardsBelow], 'overflow-hidden rounded-xl border border-border bg-surface-1 shadow-card')}>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[0.9375rem]">
            <caption className="visually-hidden">{caption}</caption>
            <thead>
              <tr className="border-b border-border bg-surface-2/60">
                {columns.map((column) => {
                  const active = sort?.columnId === column.id;
                  const ariaSort = active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : column.sortValue ? 'none' : undefined;
                  return (
                    <th
                      key={column.id}
                      scope="col"
                      aria-sort={ariaSort}
                      style={{ width: column.width }}
                      className={cn(
                        'h-11 px-4 text-caption font-semibold tracking-wide whitespace-nowrap text-subtle uppercase',
                        alignClass[column.align ?? 'left'],
                      )}
                    >
                      {column.sortValue ? (
                        <button
                          type="button"
                          onClick={() => toggleSort(column.id)}
                          className={cn(
                            'group/sort -mx-2 inline-flex h-9 items-center gap-1.5 rounded-sm px-2 uppercase transition-colors hover:text-fg',
                            active && 'text-fg',
                            column.align === 'right' && 'flex-row-reverse',
                          )}
                        >
                          {column.header}
                          {active ? (
                            sort.direction === 'asc' ? (
                              <ArrowUp aria-hidden className="size-3.5 text-primary" />
                            ) : (
                              <ArrowDown aria-hidden className="size-3.5 text-primary" />
                            )
                          ) : (
                            <ChevronsUpDown aria-hidden className="size-3.5 opacity-40 group-hover/sort:opacity-100" />
                          )}
                        </button>
                      ) : (
                        column.header
                      )}
                    </th>
                  );
                })}
                {onRowClick ? <th aria-hidden className="w-10" /> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading && rows.length === 0
                ? skeleton.map((i) => (
                    <tr key={i}>
                      {columns.map((c) => (
                        <td key={c.id} className="px-4 py-4">
                          <Skeleton variant="text" className={i % 2 ? 'w-3/4' : 'w-1/2'} />
                        </td>
                      ))}
                      {onRowClick ? <td /> : null}
                    </tr>
                  ))
                : sorted.map((row) => {
                    const key = getRowKey(row);
                    const selected = selectedKey === key;
                    return (
                      <tr
                        key={key}
                        aria-selected={selectedKey !== undefined ? selected : undefined}
                        className={cn(
                          'relative transition-colors',
                          onRowClick && 'cursor-pointer hover:bg-fg/[0.035]',
                          selected && 'bg-primary/8',
                        )}
                      >
                        {columns.map((column) => (
                          <td
                            key={column.id}
                            className={cn(
                              'px-4 py-3 align-middle',
                              !column.wrap && 'whitespace-nowrap',
                              alignClass[column.align ?? 'left'],
                              column.className,
                            )}
                          >
                            {onRowClick && column === titleColumn ? (
                              <button
                                type="button"
                                onClick={() => onRowClick(row)}
                                className="text-left font-semibold text-fg after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:rounded-md focus-visible:after:outline-[length:var(--ias-focus-width)] focus-visible:after:outline-focus focus-visible:after:outline-solid focus-visible:after:-outline-offset-2"
                              >
                                {column.cell(row)}
                              </button>
                            ) : (
                              column.cell(row)
                            )}
                          </td>
                        ))}
                        {onRowClick ? (
                          <td className="pr-3 text-right">
                            <ChevronRight aria-hidden className="ml-auto size-4.5 text-subtle" />
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
            </tbody>
          </table>
        </div>
      </div>

      {/* ───────── Cards (phones) ───────── */}
      <ul role="list" aria-label={caption} className={cn(cardsShow[cardsBelow], 'flex flex-col gap-2.5')}>
        {loading && rows.length === 0
          ? skeleton.slice(0, 3).map((i) => (
              <li key={i} className="rounded-xl border border-border bg-surface-1 p-4">
                <Skeleton variant="text" className="w-1/2" />
                <Skeleton variant="text" className="mt-3 w-3/4" />
              </li>
            ))
          : sorted.map((row) => {
              const key = getRowKey(row);
              const title = titleColumn ? titleColumn.cell(row) : null;
              const subtitle = columns.filter((c) => c.mobile === 'subtitle');
              const meta = columns.filter((c) => c.mobile === 'meta');
              const fields = columns.filter((c) => c !== titleColumn && (c.mobile ?? 'field') === 'field');
              const content = (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-fg">{title}</div>
                      {subtitle.map((c) => (
                        <div key={c.id} className="mt-0.5 text-caption text-muted">
                          {c.cell(row)}
                        </div>
                      ))}
                    </div>
                    {meta.length ? (
                      <div className="flex shrink-0 flex-col items-end gap-1.5">
                        {meta.map((c) => (
                          <div key={c.id}>{c.cell(row)}</div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                  {fields.length ? (
                    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-border pt-3">
                      {fields.map((c) => (
                        <div key={c.id} className="min-w-0">
                          <dt className="text-[0.6875rem] font-semibold tracking-wide text-subtle uppercase">{c.header}</dt>
                          <dd className="mt-0.5 truncate text-sm text-fg">{c.cell(row)}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                </>
              );
              const cardClass = cn(
                'block w-full rounded-xl border bg-surface-1 p-4 text-left shadow-card',
                selectedKey === key ? 'border-primary/60' : 'border-border',
              );
              return (
                <li key={key}>
                  {onRowClick ? (
                    <button
                      type="button"
                      onClick={() => onRowClick(row)}
                      className={cn(cardClass, 'transition-[transform,border-color] duration-150 active:scale-[0.99] active:border-primary/50')}
                    >
                      {content}
                    </button>
                  ) : (
                    <div className={cardClass}>{content}</div>
                  )}
                </li>
              );
            })}
      </ul>
      {sort ? (
        <span className="visually-hidden" aria-live="polite">
          {t(sort.direction === 'asc' ? 'table.sortAscending' : 'table.sortDescending')}
        </span>
      ) : null}
    </div>
  );
}
