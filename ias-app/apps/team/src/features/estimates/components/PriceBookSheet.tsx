import { useMemo, useState, type FormEvent } from 'react';
import { Check, Plus, Search, Tag } from 'lucide-react';
import {
  PRICE_BOOK_CATEGORIES,
  type Language,
  type Page,
  type PriceBookCategory,
  type PriceBookItemDto,
} from '@ias/shared';
import {
  Button,
  Combobox,
  EmptyState,
  ErrorState,
  Input,
  MoneyText,
  Sheet,
  Skeleton,
  cn,
  useFormatters,
  useToast,
} from '@ias/ui';
import { api } from '../../../lib/api';
import { errorMessage } from '../../../lib/errors';
import { parseCentsInput } from '../../../lib/money';
import { filterPriceBookItems, subcategoriesOf } from '../../../pages/pricebook/model';
import { useAddLine, usePriceBook } from '../api';
import { useEstimatesT } from '../i18n';
import { stripQuoteSuffix } from '../totals';

/** Name and description as the customer will read them on the estimate. */
export function itemName(item: PriceBookItemDto, language: Language): string {
  return language === 'es' && item.nameEs ? item.nameEs : item.name;
}
function itemDescription(item: PriceBookItemDto, language: Language): string | null {
  return language === 'es' && item.descriptionEs ? item.descriptionEs : item.description;
}

/** Local search over the cached price book (accent-insensitive: code, either name, part number, subcategory). */
export function filterPriceBook(
  items: readonly PriceBookItemDto[],
  query: string,
  category: PriceBookCategory | 'all',
  subcategory: string = 'all',
): PriceBookItemDto[] {
  return filterPriceBookItems(items, query, category, subcategory);
}

/** "S-0077 · PRCFD455A · each": what identifies the item under its name. */
function itemMeta(item: PriceBookItemDto): string {
  return [item.code, item.partNumber, item.unit].filter(Boolean).join(' · ');
}

/**
 * Pick items from the price list for one option. Each tap adds a line (the
 * sheet stays open to add more); names show in the customer's language.
 */
export function PriceBookSheet({
  open,
  onClose,
  estimateId,
  optionId,
  optionName,
  language,
  showCosts,
}: {
  open: boolean;
  onClose: () => void;
  estimateId: string;
  optionId: string;
  optionName: string;
  language: Language;
  showCosts: boolean;
}) {
  const t = useEstimatesT();
  const f = useFormatters();
  const toast = useToast();
  const book = usePriceBook();
  const add = useAddLine(estimateId);
  const [category, setCategoryState] = useState<PriceBookCategory | 'all'>('all');
  const [subcategory, setSubcategory] = useState<string>('all');
  const setCategory = (next: PriceBookCategory | 'all') => {
    setCategoryState(next);
    setSubcategory('all');
  };
  const [added, setAdded] = useState<Record<string, number>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  // A "quote on site" item has no list price: the technician types the quoted amount before the line exists.
  const [quoting, setQuoting] = useState<PriceBookItemDto | null>(null);
  const [quotePrice, setQuotePrice] = useState('');
  const [quoteError, setQuoteError] = useState<string | undefined>();

  const counts = useMemo(() => {
    const map = new Map<PriceBookCategory, number>();
    for (const item of book.data ?? []) map.set(item.category, (map.get(item.category) ?? 0) + 1);
    return map;
  }, [book.data]);
  const subcategories = useMemo(
    () => (category === 'all' ? [] : subcategoriesOf(book.data ?? [], category)),
    [book.data, category],
  );
  const visible = useMemo(
    () => filterPriceBook(book.data ?? [], '', category, subcategory),
    [book.data, category, subcategory],
  );

  const addItem = (item: PriceBookItemDto, priced?: { unitPriceCents: number; description: string }) => {
    setBusyId(item.id);
    add.mutate(
      { optionId, input: { priceBookItemId: item.id, quantity: 1, ...(priced ?? {}) } },
      {
        onSuccess: () => {
          setAdded((a) => ({ ...a, [item.id]: (a[item.id] ?? 0) + 1 }));
          setQuoting(null);
          // The row's check mark is the visible feedback; screen readers hear this.
          setAnnouncement(
            `${t('estimates.pricebook.added', { option: optionName })}: ${itemName(item, language)}`,
          );
        },
        onError: (e) =>
          toast.error(
            t('estimates.line.saveFailed'),
            errorMessage(e, t('estimates.error.generic')),
          ),
        onSettled: () => setBusyId(null),
      },
    );
  };

  /** Tap on an item: priced items go straight on the estimate; a $0 one asks for its price first. */
  const pick = (item: PriceBookItemDto) => {
    if (item.unitPriceCents > 0) {
      addItem(item);
      return;
    }
    setQuoting(item);
    setQuotePrice('');
    setQuoteError(undefined);
  };

  const submitQuote = (event: FormEvent) => {
    event.preventDefault();
    if (!quoting) return;
    const cents = parseCentsInput(quotePrice);
    if (cents === null || cents <= 0) {
      setQuoteError(t('estimates.line.priceInvalid'));
      return;
    }
    setQuoteError(undefined);
    addItem(quoting, { unitPriceCents: cents, description: stripQuoteSuffix(itemName(quoting, language)) });
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      width="lg"
      title={t('estimates.pricebook.title', { option: optionName })}
      description={t('estimates.pricebook.description', {
        language: t(`estimates.language.${language}`),
      })}
    >
      <span className="sr-only" role="status" aria-live="polite">
        {announcement}
      </span>
      <div className="sticky top-0 z-10 -mx-5 flex flex-col gap-3 bg-surface-1 px-5 pb-3 sm:-mx-6 sm:px-6">
        <Combobox<PriceBookItemDto>
          label={t('estimates.pricebook.search')}
          hideLabel
          placeholder={t('estimates.pricebook.searchPlaceholder')}
          leading={<Search aria-hidden />}
          value={null}
          onChange={(item) => item && pick(item)}
          minChars={1}
          debounceMs={200}
          // Typing searches the whole list: a part number or a name must be found even while a category chip narrows the list below.
          loadOptions={async (q) => {
            const cached = book.data;
            if (cached) return filterPriceBook(cached, q, 'all').slice(0, 30);
            const res = await api.get<Page<PriceBookItemDto>>('/team/pricebook', { q, limit: 30 });
            return res.items;
          }}
          getOptionKey={(item) => item.id}
          getOptionLabel={(item) => itemName(item, language)}
          renderOption={(item) => (
            <span className="flex min-w-0 flex-1 items-center justify-between gap-3">
              <span className="min-w-0">
                <span className="block truncate font-medium">{itemName(item, language)}</span>
                <span className="block truncate text-caption text-muted">
                  {itemMeta(item)} · {t(`estimates.category.${item.category}`)}
                </span>
              </span>
              <MoneyText cents={item.unitPriceCents} size="sm" strong />
            </span>
          )}
        />
        <div
          className="scrollbar-none -mx-5 flex gap-2 overflow-x-auto px-5 sm:-mx-6 sm:px-6"
          role="group"
          aria-label={t('estimates.pricebook.categories')}
        >
          {(['all', ...PRICE_BOOK_CATEGORIES.filter((c) => counts.has(c))] as const).map((c) => {
            const active = c === category;
            return (
              <button
                key={c}
                type="button"
                aria-pressed={active}
                onClick={() => setCategory(c)}
                className={cn(
                  'inline-flex h-10 shrink-0 items-center gap-1.5 rounded-pill border px-3.5 text-sm font-semibold transition-colors pointer-coarse:h-11',
                  active
                    ? 'border-primary bg-primary/14 text-primary'
                    : 'border-border-strong/60 text-muted hover:text-fg',
                )}
              >
                {c === 'all' ? t('estimates.pricebook.all') : t(`estimates.category.${c}`)}
                <span className="text-caption tabular-nums opacity-75">
                  {c === 'all' ? (book.data?.length ?? 0) : counts.get(c)}
                </span>
              </button>
            );
          })}
        </div>
        {subcategories.length > 1 ? (
          <div
            className="scrollbar-none -mx-5 flex gap-1.5 overflow-x-auto px-5 sm:-mx-6 sm:px-6"
            role="group"
            aria-label={t('estimates.pricebook.subcategories')}
          >
            {[{ subcategory: 'all', count: counts.get(category as PriceBookCategory) ?? 0 }, ...subcategories].map(
              ({ subcategory: sub, count }) => {
                const active = sub === subcategory;
                return (
                  <button
                    key={sub}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSubcategory(sub)}
                    className={cn(
                      'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-pill px-3 text-caption font-semibold transition-colors pointer-coarse:h-11',
                      active ? 'bg-primary/14 text-primary' : 'bg-surface-2 text-muted hover:text-fg',
                    )}
                  >
                    {sub === 'all' ? t('estimates.pricebook.all') : sub}
                    <span className="tabular-nums opacity-75">{count}</span>
                  </button>
                );
              },
            )}
          </div>
        ) : null}
      </div>

      {quoting ? (
        <form
          onSubmit={submitQuote}
          className="my-3 grid gap-3 rounded-xl border border-accent/40 bg-accent/8 p-4"
          aria-label={t('estimates.pricebook.quoteTitle', { item: stripQuoteSuffix(itemName(quoting, language)) })}
        >
          <div className="flex items-start gap-2.5">
            <Tag aria-hidden className="mt-0.5 size-5 shrink-0 text-accent" />
            <div className="min-w-0">
              <div className="font-bold text-fg">
                {t('estimates.pricebook.quoteTitle', { item: stripQuoteSuffix(itemName(quoting, language)) })}
              </div>
              <p className="text-sm text-muted">{t('estimates.pricebook.quoteHint')}</p>
            </div>
          </div>
          <Input
            label={t('estimates.pricebook.quotePrice')}
            inputMode="decimal"
            leading={<span className="font-semibold text-subtle">$</span>}
            value={quotePrice}
            onChange={(e) => setQuotePrice(e.target.value)}
            error={quoteError}
            autoFocus
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setQuoting(null)}>
              {t('estimates.common.cancel')}
            </Button>
            <Button type="submit" loading={busyId === quoting.id} iconLeft={<Plus aria-hidden />}>
              {t('estimates.line.addLine')}
            </Button>
          </div>
        </form>
      ) : null}

      {book.isPending ? (
        <div className="flex flex-col gap-2 py-2">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-16 rounded-lg" />
          ))}
        </div>
      ) : book.isError ? (
        <ErrorState size="sm" onRetry={() => void book.refetch()} />
      ) : visible.length === 0 ? (
        <EmptyState size="sm" title={t('estimates.pricebook.empty')} />
      ) : (
        <ul className="flex flex-col divide-y divide-border pb-4">
          {visible.map((item) => {
            const count = added[item.id] ?? 0;
            const description = itemDescription(item, language);
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => pick(item)}
                  disabled={busyId === item.id}
                  className="group flex w-full items-center gap-3 py-3 text-left disabled:opacity-60"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-[0.9375rem] leading-snug font-semibold text-fg">
                      {itemName(item, language)}
                    </span>
                    <span className="mt-0.5 block truncate text-caption text-subtle">
                      {itemMeta(item)}
                      {description ? ` · ${description}` : ''}
                    </span>
                    {showCosts && item.unitCostCents != null ? (
                      <span className="block text-caption text-violet">
                        {t('estimates.totals.cost')} {f.money(item.unitCostCents)}
                      </span>
                    ) : null}
                  </span>
                  {item.unitPriceCents > 0 ? (
                    <MoneyText cents={item.unitPriceCents} strong className="shrink-0" />
                  ) : (
                    <span className="shrink-0 text-caption font-semibold text-accent">{t('estimates.pricebook.quoteOnSite')}</span>
                  )}
                  <span
                    className={cn(
                      'relative grid size-11 shrink-0 place-items-center rounded-full border transition-colors',
                      count
                        ? 'border-success/40 bg-success/15 text-success'
                        : 'border-primary/30 bg-primary/12 text-primary group-hover:bg-primary/20',
                    )}
                    aria-hidden
                  >
                    {count ? (
                      <Check className="size-5" strokeWidth={2.6} />
                    ) : (
                      <Plus className="size-5" strokeWidth={2.6} />
                    )}
                    {count > 1 ? (
                      <span className="absolute -top-1 -right-1 grid size-5 place-items-center rounded-full bg-success text-[0.625rem] font-bold text-bg">
                        {count}
                      </span>
                    ) : null}
                  </span>
                  <span className="sr-only">
                    {t('estimates.pricebook.addAria', { item: itemName(item, language) })}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Sheet>
  );
}
