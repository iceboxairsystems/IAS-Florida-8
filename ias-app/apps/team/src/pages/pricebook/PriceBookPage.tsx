import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Download, FileUp, Lock, Plus, Tags } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  DataTable,
  Dialog,
  EmptyState,
  ErrorState,
  Input,
  LoadMore,
  MoneyText,
  PageHeader,
  SearchInput,
  SegmentedControl,
  Select,
  Sheet,
  Textarea,
  useFormatters,
  useToast,
  type DataTableColumn,
} from '@ias/ui';
import {
  PRICE_BOOK_CATEGORIES,
  PRICE_BOOK_CSV_COLUMNS,
  type CreatePriceBookItemInput,
  type PriceBookCategory,
  type PriceBookImportResult,
  type PriceBookItemDto,
} from '@ias/shared';
import { usePaged } from '../../api/common';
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

export function PriceBookPage() {
  const t = useAppT();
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
  const list = usePaged<PriceBookItemDto>(['pricebook'], '/team/pricebook', { q: q || undefined, category, active }, { limit: 100 });
  const [editing, setEditing] = useState<PriceBookItemDto | 'new' | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const columns: DataTableColumn<PriceBookItemDto>[] = [
    { id: 'code', header: t('pricebook.code'), width: '120px', sortValue: (i) => i.code, mobile: 'hidden', cell: (i) => <span className="font-mono text-caption text-muted">{i.code}</span> },
    {
      id: 'name',
      header: t('common.name'),
      mobile: 'title',
      wrap: true,
      sortValue: (i) => i.name,
      cell: (i) => (
        <span className="flex min-w-0 flex-col">
          <span className="font-semibold text-fg">{f.language === 'es' && i.nameEs ? i.nameEs : i.name}</span>
          <span className="truncate text-caption text-subtle">
            {f.language === 'es' ? i.name : (i.nameEs ?? '')} {!i.active ? `· ${t('pricebook.inactive')}` : ''}
          </span>
        </span>
      ),
    },
    { id: 'category', header: t('pricebook.category'), mobile: 'subtitle', sortValue: (i) => i.category, cell: (i) => <Badge size="sm">{t(`pricebook.cat.${i.category}`)}</Badge> },
    {
      id: 'price',
      header: t('pricebook.price'),
      align: 'right',
      mobile: 'meta',
      sortValue: (i) => i.unitPriceCents,
      cell: (i) => (
        <span className="tabular-nums">
          <MoneyText cents={i.unitPriceCents} strong />
          <span className="text-caption text-subtle"> / {i.unit}</span>
        </span>
      ),
    },
    ...(owner
      ? [
          {
            id: 'cost',
            header: t('pricebook.cost'),
            align: 'right' as const,
            sortValue: (i: PriceBookItemDto) => i.unitCostCents ?? -1,
            cell: (i: PriceBookItemDto) => (i.unitCostCents != null ? <MoneyText cents={i.unitCostCents} tone="muted" /> : <span className="text-subtle">—</span>),
          },
          {
            id: 'margin',
            header: t('invoices.margin'),
            align: 'right' as const,
            sortValue: (i: PriceBookItemDto) => (i.unitCostCents != null && i.unitPriceCents ? (i.unitPriceCents - i.unitCostCents) / i.unitPriceCents : -1),
            cell: (i: PriceBookItemDto) =>
              i.unitCostCents != null && i.unitPriceCents > 0 ? (
                <span className="font-semibold text-success tabular-nums">{f.percent((i.unitPriceCents - i.unitCostCents) / i.unitPriceCents)}</span>
              ) : (
                <span className="text-subtle">—</span>
              ),
          },
        ]
      : []),
    {
      id: 'flags',
      header: t('pricebook.flags'),
      mobile: 'hidden',
      cell: (i) => (
        <span className="flex flex-wrap gap-1">
          {i.taxable ? <Badge size="sm" tone="neutral">{t('invoices.taxable')}</Badge> : null}
          {i.memberDiscountEligible ? <Badge size="sm" tone="primary">{t('pricebook.memberDiscount')}</Badge> : null}
        </span>
      ),
    },
  ];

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
          <SearchInput className="lg:max-w-md lg:flex-1" label={t('common.search')} placeholder={t('pricebook.search')} defaultValue={q} onSearch={(v) => set('q', v || null)} loading={list.isFetching && !list.isFetchingNextPage} />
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
      ) : (
        <>
          <DataTable
            caption={t('nav.pricebook')}
            columns={columns}
            rows={list.items}
            getRowKey={(i) => i.id}
            onRowClick={(i) => setEditing(i)}
            loading={list.isLoading}
            empty={<EmptyState icon={Tags} title={t('pricebook.empty')} />}
          />
          <LoadMore className="mt-4" hasMore={Boolean(list.hasNextPage)} loading={list.isFetchingNextPage} onLoadMore={() => void list.fetchNextPage()} shown={list.items.length} />
        </>
      )}
      {editing ? <ItemSheet item={editing === 'new' ? null : editing} readOnly={!canWrite} owner={owner} onClose={() => setEditing(null)} /> : null}
      {importOpen ? <ImportDialog onClose={() => setImportOpen(false)} /> : null}
    </>
  );
}

function ItemSheet({ item, readOnly, owner, onClose }: { item: PriceBookItemDto | null; readOnly: boolean; owner: boolean; onClose: () => void }) {
  const t = useAppT();
  const toast = useToast();
  const qc = useQueryClient();
  const [form, setForm] = useState({
    code: item?.code ?? '',
    name: item?.name ?? '',
    nameEs: item?.nameEs ?? '',
    description: item?.description ?? '',
    descriptionEs: item?.descriptionEs ?? '',
    category: item?.category ?? ('repair' as PriceBookCategory),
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
                    unit: form.unit,
                    unitPriceCents: price,
                    ...(owner ? { unitCostCents: cost } : {}),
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
