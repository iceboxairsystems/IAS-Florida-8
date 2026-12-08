import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Download,
  FileUp,
  Lock,
  Plus,
  SearchX,
  StickyNote,
  Tags,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Dialog,
  EmptyState,
  ErrorState,
  Input,
  MoneyText,
  PageHeader,
  SearchInput,
  SegmentedControl,
  Select,
  Sheet,
  Skeleton,
  Textarea,
  cn,
  useFormatters,
  useToast,
} from '@ias/ui';
import {
  PRICE_BOOK_CATEGORIES,
  PRICE_BOOK_CSV_COLUMNS,
  type CreatePriceBookItemInput,
  type Language,
  type Page,
  type PriceBookCategory,
  type PriceBookImportResult,
  type PriceBookItemDto,
} from '@ias/shared';
import { useWho } from '../../auth/AuthProvider';
import { hasPermission } from '../../auth/logic';
import { CsvPicker, type PickedCsv } from '../../components/CsvPicker';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { downloadApiFile } from '../../lib/files';
import { centsToInput, parseCentsInput } from '../../lib/money';
import { todayLocal } from '../../lib/time';
import { usePageTitle } from '../../lib/title';
import { useAppT } from '../../i18n';
import { filterPriceBookItems, groupPriceBook, marginOf, type PriceBookGroup, type PriceBookSubgroup } from './model';
import { usePriceBookStrings } from './strings';

type ActiveFilter = 'true' | 'false' | 'all';

/**
 * The whole list (about 430 items) in one query, so search and grouping are
 * instant. Shares the ['pricebook'] key prefix the edit sheet invalidates.
 */
function usePriceBookAll(active: ActiveFilter) {
  return useQuery({
    queryKey: ['pricebook', 'page', active],
    queryFn: async () => {
      const items: PriceBookItemDto[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 20; page++) {
        const res = await api.get<Page<PriceBookItemDto>>('/team/pricebook', { limit: 500, active, cursor });
        items.push(...res.items);
        if (!res.nextCursor) break;
        cursor = res.nextCursor;
      }
      return items;
    },
    placeholderData: keepPreviousData,
  });
}

const COLLAPSED_KEY = 'ias.pricebook.collapsed';

/** Groups the person closed last time (per browser; a convenience, never required). */
function readCollapsed(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(COLLAPSED_KEY) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []);
  } catch {
    return new Set();
  }
}

function writeCollapsed(keys: Set<string>): void {
  try {
    window.localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...keys]));
  } catch {
    /* private mode or blocked storage: the page still works */
  }
}

export function PriceBookPage() {
  const t = useAppT();
  const s = usePriceBookStrings();
  const f = useFormatters();
  const toast = useToast();
  const who = useWho();
  usePageTitle(t('nav.pricebook'));
  const owner = hasPermission(who, 'costs.view');
  const canWrite = hasPermission(who, 'pricebook.write');
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const category = (PRICE_BOOK_CATEGORIES as readonly string[]).includes(params.get('category') ?? '') ? (params.get('category') as PriceBookCategory) : undefined;
  const active = (['true', 'false', 'all'] as const).find((v) => v === params.get('active')) ?? 'true';
  const set = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const list = usePriceBookAll(active);
  const items = useMemo(() => list.data ?? [], [list.data]);
  const filtered = useMemo(() => filterPriceBookItems(items, q, category ?? 'all'), [items, q, category]);
  const groups = useMemo(() => groupPriceBook(filtered), [filtered]);
  const [collapsed, setCollapsed] = useState<Set<string>>(readCollapsed);
  const searching = q.trim() !== '';
  const isOpen = (key: string) => searching || !collapsed.has(key);
  const updateCollapsed = (next: Set<string>) => {
    writeCollapsed(next);
    setCollapsed(next);
  };
  const toggle = (key: string) => {
    const next = new Set(collapsed);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    updateCollapsed(next);
  };
  const allCollapsed = groups.length > 0 && groups.every((g) => collapsed.has(g.category));
  const [editing, setEditing] = useState<PriceBookItemDto | 'new' | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  return (
    <>
      <PageHeader
        title={t('nav.pricebook')}
        subtitle={canWrite ? t('pricebook.subtitleOwner') : t('pricebook.subtitle')}
        actions={
          <>
            {hasPermission(who, 'exports.run') ? (
              <Button
                variant="ghost"
                iconLeft={<Download aria-hidden />}
                loading={exporting}
                onClick={async () => {
                  setExporting(true);
                  try {
                    await downloadApiFile('/team/pricebook/export.csv', `ias-pricebook-${todayLocal()}.csv`, { active: 'all' });
                  } catch {
                    toast.error(t('common.errorRetry'));
                  } finally {
                    setExporting(false);
                  }
                }}
              >
                {t('common.export')}
              </Button>
            ) : null}
            {canWrite ? (
              <>
                <Button variant="outline" iconLeft={<FileUp aria-hidden />} onClick={() => setImportOpen(true)}>
                  {t('pricebook.import')}
                </Button>
                <Button iconLeft={<Plus aria-hidden />} onClick={() => setEditing('new')}>
                  {t('pricebook.new')}
                </Button>
              </>
            ) : null}
          </>
        }
      >
        <div className="flex min-w-0 flex-col gap-3 lg:flex-row lg:items-center">
          <SearchInput
            className="lg:max-w-md lg:flex-1"
            label={t('common.search')}
            placeholder={s('searchPlaceholder')}
            defaultValue={q}
            debounceMs={150}
            onSearch={(v) => set('q', v || null)}
            loading={list.isFetching && !list.isPending}
          />
          <Select
            label={t('pricebook.category')}
            hideLabel
            value={category ?? ''}
            onChange={(e) => set('category', e.target.value || null)}
            options={[{ value: '', label: t('pricebook.allCategories') }, ...PRICE_BOOK_CATEGORIES.map((c) => ({ value: c, label: t(`pricebook.cat.${c}`) }))]}
            wrapperClassName="lg:w-56"
          />
          <SegmentedControl
            aria-label={t('common.status')}
            size="sm"
            value={active}
            onChange={(v) => set('active', v === 'true' ? null : v)}
            options={[
              { value: 'true', label: t('pricebook.active') },
              { value: 'false', label: t('pricebook.inactiveTab') },
              { value: 'all', label: t('common.all') },
            ]}
          />
          <Button
            variant="ghost"
            size="sm"
            className="lg:ml-auto"
            iconLeft={allCollapsed ? <ChevronsUpDown aria-hidden /> : <ChevronsDownUp aria-hidden />}
            disabled={groups.length === 0 || searching}
            onClick={() => updateCollapsed(allCollapsed ? new Set() : new Set(groups.map((g) => g.category)))}
          >
            {allCollapsed ? s('expandAll') : s('collapseAll')}
          </Button>
        </div>
      </PageHeader>
      {owner ? (
        <p className="mb-3 flex items-center gap-1.5 text-caption text-violet">
          <Lock aria-hidden className="size-3.5" />
          {t('pricebook.costsOwnerOnly')}
        </p>
      ) : null}
      {list.isError && !list.data ? (
        <ErrorState onRetry={() => void list.refetch()} />
      ) : list.isPending ? (
        <div className="flex flex-col gap-3" aria-busy="true">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-28 rounded-xl" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState icon={Tags} title={t('pricebook.empty')} />
      ) : groups.length === 0 ? (
        <EmptyState
          icon={SearchX}
          title={s('noMatches')}
          description={s('noMatchesHint')}
          action={
            <Button variant="outline" onClick={() => set('q', null)}>
              {s('clearSearch')}
            </Button>
          }
        />
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-caption text-subtle tabular-nums">{s('showing', { shown: filtered.length, total: items.length })}</p>
          {groups.map((group) => (
            <CategoryGroup
              key={group.category}
              group={group}
              open={isOpen(group.category)}
              isSubgroupOpen={isOpen}
              onToggle={toggle}
              owner={owner}
              language={f.language}
              percent={f.percent}
              onOpenItem={setEditing}
            />
          ))}
        </div>
      )}
      {editing ? <ItemSheet item={editing === 'new' ? null : editing} readOnly={!canWrite} owner={owner} onClose={() => setEditing(null)} /> : null}
      {importOpen ? <ImportDialog onClose={() => setImportOpen(false)} /> : null}
    </>
  );
}

interface GroupProps {
  owner: boolean;
  language: Language;
  percent: (value: number) => string;
  onOpenItem: (item: PriceBookItemDto) => void;
}

/** One category: a card with a collapsible header, then one block per subcategory. */
function CategoryGroup({
  group,
  open,
  isSubgroupOpen,
  onToggle,
  ...rest
}: GroupProps & {
  group: PriceBookGroup;
  open: boolean;
  isSubgroupOpen: (key: string) => boolean;
  onToggle: (key: string) => void;
}) {
  const t = useAppT();
  const s = usePriceBookStrings();
  const name = t(`pricebook.cat.${group.category}`);
  const single = group.subgroups.length === 1 && group.subgroups[0]!.subcategory === null;
  return (
    // 400+ rows: groups below the fold are laid out only when they scroll into view.
    <Card as="section" padding="none" className="overflow-hidden [contain-intrinsic-size:auto_40rem] [content-visibility:auto]">
      <h2 className="m-0">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => onToggle(group.category)}
          className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-2/60"
        >
          <ChevronDown aria-hidden className={cn('size-5 shrink-0 text-subtle transition-transform duration-200', !open && '-rotate-90')} />
          <span className="font-display text-heading text-fg">{name}</span>
          <Badge size="sm" tone="neutral">
            {group.count === 1 ? s('item') : s('items', { count: group.count })}
          </Badge>
          <span className="sr-only">{open ? s('collapse', { name }) : s('expand', { name })}</span>
        </button>
      </h2>
      {open ? (
        <div className="border-t border-border">
          {group.subgroups.map((sub) =>
            single ? (
              <ItemList key={sub.key} items={sub.items} {...rest} />
            ) : (
              <SubcategoryGroup key={sub.key} sub={sub} open={isSubgroupOpen(sub.key)} onToggle={onToggle} {...rest} />
            ),
          )}
        </div>
      ) : null}
    </Card>
  );
}

function SubcategoryGroup({ sub, open, onToggle, ...rest }: GroupProps & { sub: PriceBookSubgroup; open: boolean; onToggle: (key: string) => void }) {
  const s = usePriceBookStrings();
  const name = sub.subcategory ?? s('noSubcategory');
  return (
    <div className="border-b border-border last:border-b-0">
      <h3 className="m-0">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => onToggle(sub.key)}
          className="flex min-h-11 w-full items-center gap-2 bg-surface-2/40 px-4 py-2 text-left text-sm transition-colors hover:bg-surface-2"
        >
          <ChevronDown aria-hidden className={cn('size-4 shrink-0 text-subtle transition-transform duration-200', !open && '-rotate-90')} />
          <span className="font-semibold text-muted">{name}</span>
          <span className="text-caption text-subtle tabular-nums">{sub.items.length}</span>
          <span className="sr-only">{open ? s('collapse', { name }) : s('expand', { name })}</span>
        </button>
      </h3>
      {open ? <ItemList items={sub.items} {...rest} /> : null}
    </div>
  );
}

function ItemList({ items, ...rest }: GroupProps & { items: PriceBookItemDto[] }) {
  return (
    <ul className="divide-y divide-border">
      {items.map((item) => (
        <ItemRow key={item.id} item={item} {...rest} />
      ))}
    </ul>
  );
}

/** One item: name in the app language with the other below, code, part number, price per unit; cost and margin for the owner. */
function ItemRow({ item, owner, language, percent, onOpenItem }: GroupProps & { item: PriceBookItemDto }) {
  const t = useAppT();
  const s = usePriceBookStrings();
  const primary = language === 'es' && item.nameEs ? item.nameEs : item.name;
  const secondary = language === 'es' ? (item.nameEs ? item.name : null) : item.nameEs;
  const margin = marginOf(item);
  const meta = [secondary, item.partNumber ? `${s('partNumberShort')} ${item.partNumber}` : null, item.taxable ? t('invoices.taxable') : null, item.memberDiscountEligible ? t('pricebook.memberDiscount') : null].filter(Boolean);
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpenItem(item)}
        aria-label={s('openItem', { name: primary })}
        className={cn(
          'grid w-full min-h-14 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-2.5 text-left transition-colors hover:bg-surface-2/60 focus-visible:bg-surface-2/60',
          owner ? 'sm:grid-cols-[6.5rem_minmax(0,1fr)_7.5rem_9rem]' : 'sm:grid-cols-[6.5rem_minmax(0,1fr)_7.5rem]',
          !item.active && 'opacity-70',
        )}
      >
        <span className="hidden font-mono text-caption text-muted sm:block">{item.code}</span>
        <span className="min-w-0">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-semibold text-fg">{primary}</span>
            {!item.active ? (
              <Badge size="sm" tone="neutral">
                {s('inactiveBadge')}
              </Badge>
            ) : null}
            {item.internalNotes ? <StickyNote aria-label={s('hasNotes')} role="img" className="size-3.5 shrink-0 text-violet" /> : null}
          </span>
          <span className="block truncate text-caption text-subtle">
            <span className="font-mono sm:hidden">{item.code}</span>
            {meta.length ? <span className="sm:hidden"> · </span> : null}
            {meta.join(' · ')}
          </span>
        </span>
        <span className="text-right tabular-nums">
          {item.unitPriceCents > 0 ? (
            <MoneyText cents={item.unitPriceCents} strong />
          ) : (
            <span className="text-caption font-semibold text-accent">{s('quoteOnSite')}</span>
          )}
          <span className="block text-caption text-subtle">{s('perUnit', { unit: item.unit })}</span>
        </span>
        {owner ? (
          <span className="col-span-2 flex items-baseline justify-end gap-3 text-caption tabular-nums sm:col-span-1 sm:flex-col sm:items-end sm:gap-0">
            <span className="text-subtle">
              {s('costShort')} {item.unitCostCents != null ? <MoneyText cents={item.unitCostCents} tone="muted" size="sm" /> : '—'}
            </span>
            <span className={margin != null ? 'font-semibold text-success' : 'text-subtle'}>
              {s('margin')} {margin != null ? percent(margin) : '—'}
            </span>
          </span>
        ) : null}
      </button>
    </li>
  );
}

function ItemSheet({ item, readOnly, owner, onClose }: { item: PriceBookItemDto | null; readOnly: boolean; owner: boolean; onClose: () => void }) {
  const t = useAppT();
  const s = usePriceBookStrings();
  const toast = useToast();
  const qc = useQueryClient();
  const [form, setForm] = useState({
    code: item?.code ?? '',
    name: item?.name ?? '',
    nameEs: item?.nameEs ?? '',
    description: item?.description ?? '',
    descriptionEs: item?.descriptionEs ?? '',
    category: item?.category ?? ('repair' as PriceBookCategory),
    subcategory: item?.subcategory ?? '',
    partNumber: item?.partNumber ?? '',
    internalNotes: item?.internalNotes ?? '',
    unit: item?.unit ?? 'each',
    price: centsToInput(item?.unitPriceCents ?? null),
    cost: centsToInput(item?.unitCostCents ?? null),
    taxable: item?.taxable ?? false,
    memberDiscountEligible: item?.memberDiscountEligible ?? true,
    active: item?.active ?? true,
  });
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));
  const price = parseCentsInput(form.price);
  const cost = form.cost.trim() ? parseCentsInput(form.cost) : null;
  const save = useMutation({
    mutationFn: (body: CreatePriceBookItemInput) => (item ? api.patch<PriceBookItemDto>(`/team/pricebook/${item.id}`, body) : api.post<PriceBookItemDto>('/team/pricebook', body)),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['pricebook'] }),
  });

  return (
    <Sheet
      open
      onClose={onClose}
      width="md"
      title={item ? (readOnly ? item.name : t('pricebook.edit')) : t('pricebook.new')}
      description={item ? item.code : undefined}
      footer={
        readOnly ? null : (
          <div className="flex w-full justify-end gap-2">
            <Button variant="outline" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              loading={save.isPending}
              disabled={price == null || (form.cost.trim() !== '' && cost == null)}
              onClick={async () => {
                if (price == null) return;
                try {
                  await save.mutateAsync({
                    code: form.code,
                    name: form.name,
                    nameEs: form.nameEs,
                    description: form.description,
                    descriptionEs: form.descriptionEs,
                    category: form.category,
                    subcategory: form.subcategory,
                    partNumber: form.partNumber,
                    unit: form.unit,
                    unitPriceCents: price,
                    ...(owner ? { unitCostCents: cost, internalNotes: form.internalNotes } : {}),
                    taxable: form.taxable,
                    memberDiscountEligible: form.memberDiscountEligible,
                    active: form.active,
                  });
                  toast.success(t('common.saved'));
                  onClose();
                } catch (err) {
                  setError(errorMessage(err, t('common.errorRetry')));
                }
              }}
            >
              {t('common.save')}
            </Button>
          </div>
        )
      }
    >
      <fieldset disabled={readOnly} className="grid gap-4">
        <div className="grid grid-cols-[minmax(0,1fr)_8rem] gap-3">
          <Input label={t('pricebook.code')} value={form.code} onChange={(e) => set('code', e.target.value)} className="font-mono" required />
          <Input label={t('pricebook.unit')} value={form.unit} onChange={(e) => set('unit', e.target.value)} />
        </div>
        <Input label={t('pricebook.nameEn')} value={form.name} onChange={(e) => set('name', e.target.value)} required />
        <Input label={t('pricebook.nameEs')} value={form.nameEs} onChange={(e) => set('nameEs', e.target.value)} optional />
        <Select
          label={t('pricebook.category')}
          value={form.category}
          onChange={(e) => set('category', e.target.value as PriceBookCategory)}
          options={PRICE_BOOK_CATEGORIES.map((c) => ({ value: c, label: t(`pricebook.cat.${c}`) }))}
        />
        <div className="grid grid-cols-2 gap-3">
          <Input label={s('subcategory')} value={form.subcategory} onChange={(e) => set('subcategory', e.target.value)} optional />
          <Input label={s('partNumber')} value={form.partNumber} onChange={(e) => set('partNumber', e.target.value)} className="font-mono" optional />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Input label={t('pricebook.price')} inputMode="decimal" leading="$" value={form.price} onChange={(e) => set('price', e.target.value)} error={form.price && price == null ? t('invoices.amountInvalid') : undefined} required />
          {owner ? (
            <Input
              label={t('pricebook.cost')}
              hint={t('common.ownerOnly')}
              inputMode="decimal"
              leading="$"
              value={form.cost}
              onChange={(e) => set('cost', e.target.value)}
              error={form.cost && cost == null ? t('invoices.amountInvalid') : undefined}
              optional
            />
          ) : null}
        </div>
        <Textarea label={t('pricebook.descriptionEn')} value={form.description} onChange={(e) => set('description', e.target.value)} rows={2} autoGrow optional />
        <Textarea label={t('pricebook.descriptionEs')} value={form.descriptionEs} onChange={(e) => set('descriptionEs', e.target.value)} rows={2} autoGrow optional />
        {owner || item?.internalNotes != null ? (
          <Textarea
            label={s('internalNotes')}
            hint={s('internalNotesHint')}
            value={form.internalNotes}
            onChange={(e) => set('internalNotes', e.target.value)}
            rows={2}
            autoGrow
            optional
            disabled={!owner}
          />
        ) : null}
        <Checkbox label={t('invoices.taxable')} checked={form.taxable} onChange={(e) => set('taxable', e.target.checked)} />
        <Checkbox label={t('pricebook.memberDiscountLong')} checked={form.memberDiscountEligible} onChange={(e) => set('memberDiscountEligible', e.target.checked)} />
        <Checkbox label={t('pricebook.activeLong')} checked={form.active} onChange={(e) => set('active', e.target.checked)} />
        {error ? (
          <p role="alert" className="rounded-md border border-danger/25 bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
            {error}
          </p>
        ) : null}
      </fieldset>
    </Sheet>
  );
}

function ImportDialog({ onClose }: { onClose: () => void }) {
  const t = useAppT();
  const f = useFormatters();
  const toast = useToast();
  const qc = useQueryClient();
  const [file, setFile] = useState<PickedCsv | null>(null);
  const [result, setResult] = useState<PriceBookImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: (dryRun: boolean) => api.post<PriceBookImportResult>('/team/pricebook/import', { csv: file?.text ?? '', dryRun }),
  });
  const preview = async () => {
    setError(null);
    try {
      setResult(await run.mutateAsync(true));
    } catch (err) {
      setError(errorMessage(err, t('common.errorRetry')));
    }
  };
  const apply = async () => {
    setError(null);
    try {
      const r = await run.mutateAsync(false);
      setResult(r);
      if (r.applied) {
        toast.success(t('pricebook.imported', { created: r.created, updated: r.updated }));
        void qc.invalidateQueries({ queryKey: ['pricebook'] });
      }
    } catch (err) {
      setError(errorMessage(err, t('common.errorRetry')));
    }
  };
  const changed = result ? result.rows.filter((r) => r.action !== 'unchanged') : [];
  return (
    <Dialog
      open
      onClose={onClose}
      size="xl"
      title={t('pricebook.import')}
      description={t('pricebook.importBody')}
      footer={
        result?.applied ? (
          <Button onClick={onClose}>{t('common.done')}</Button>
        ) : (
          <>
            <Button variant="outline" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            {result && !result.errorCount && !result.fileErrors.length ? (
              <Button loading={run.isPending} onClick={apply} disabled={!result.created && !result.updated}>
                {t('pricebook.applyImport', { count: result.created + result.updated })}
              </Button>
            ) : (
              <Button loading={run.isPending} onClick={preview} disabled={!file}>
                {t('import.preview')}
              </Button>
            )}
          </>
        )
      }
    >
      <div className="grid gap-4">
        {!result ? (
          <>
            <CsvPicker label={t('pricebook.import')} value={file} onChange={setFile} maxBytes={900_000} />
            <div className="flex flex-wrap gap-1">
              {PRICE_BOOK_CSV_COLUMNS.map((c) => (
                <code key={c} className="rounded-xs bg-surface-2 px-1.5 py-0.5 font-mono text-micro text-muted">
                  {c}
                </code>
              ))}
            </div>
          </>
        ) : (
          <>
            {result.applied ? (
              <div className="flex items-center gap-3 rounded-lg border border-success/30 bg-success/8 p-4 text-success">
                <CheckCircle2 aria-hidden className="size-6" />
                <span className="font-semibold">{t('pricebook.imported', { created: result.created, updated: result.updated })}</span>
              </div>
            ) : null}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {(
                [
                  ['create', result.created, 'success'],
                  ['update', result.updated, 'primary'],
                  ['unchanged', result.unchanged, 'neutral'],
                  ['error', result.errorCount, 'danger'],
                ] as const
              ).map(([key, value, tone]) => (
                <Card key={key} padding="sm">
                  <div className="text-caption text-subtle">{t(`pricebook.result.${key}`)}</div>
                  <div className={`font-display text-2xl tabular-nums ${tone === 'danger' && value ? 'text-danger' : ''}`}>{value}</div>
                </Card>
              ))}
            </div>
            {result.fileErrors.length ? (
              <ul className="rounded-md border border-danger/25 bg-danger/10 px-4 py-3 text-sm text-danger">
                {result.fileErrors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            ) : null}
            {result.errorCount && !result.applied ? <p className="text-sm text-danger">{t('pricebook.fixAndRetry')}</p> : null}
            <div className="max-h-[40dvh] overflow-auto rounded-lg border border-border">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-surface-2 text-left text-caption text-subtle">
                  <tr>
                    <th className="px-3 py-2">{t('import.col.line')}</th>
                    <th className="px-3 py-2">{t('pricebook.code')}</th>
                    <th className="px-3 py-2">{t('common.name')}</th>
                    <th className="px-3 py-2 text-right">{t('pricebook.price')}</th>
                    <th className="px-3 py-2">{t('import.col.notes')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {changed.slice(0, 300).map((r) => (
                    <tr key={r.row}>
                      <td className="px-3 py-2 text-subtle tabular-nums">{r.row}</td>
                      <td className="px-3 py-2 font-mono text-caption">{r.code}</td>
                      <td className="px-3 py-2">{r.name ?? '—'}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.unitPriceCents != null ? f.money(r.unitPriceCents) : '—'}</td>
                      <td className="px-3 py-2 text-caption">
                        <Badge size="sm" tone={r.action === 'error' ? 'danger' : r.action === 'create' ? 'success' : 'primary'}>
                          {t(`pricebook.result.${r.action}`)}
                        </Badge>{' '}
                        {r.errors.length ? <span className="text-danger">{r.errors.join(' · ')}</span> : r.changes.join(', ')}
                      </td>
                    </tr>
                  ))}
                  {!changed.length ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-muted">
                        {t('pricebook.noChanges')}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </>
        )}
        {error ? (
          <p role="alert" className="rounded-md border border-danger/25 bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
