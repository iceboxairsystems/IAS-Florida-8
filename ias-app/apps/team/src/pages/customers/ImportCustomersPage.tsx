import { useMemo, useState } from 'react';
import { CheckCircle2, CircleAlert, FileSearch, PlusCircle, RefreshCw, SkipForward, TriangleAlert } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  DataTable,
  PageHeader,
  SegmentedControl,
  Stepper,
  useToast,
  type DataTableColumn,
} from '@ias/ui';
import { CUSTOMER_IMPORT_FIELDS, CUSTOMER_IMPORT_MAX_ROWS, type CustomerImportAction, type CustomerImportResultDto, type CustomerImportRowDto } from '@ias/shared';
import { useImportCustomers } from '../../api/customers';
import { CsvPicker, type PickedCsv } from '../../components/CsvPicker';
import { LinkButton } from '../../components/LinkButton';
import { errorMessage } from '../../lib/errors';
import { usePageTitle } from '../../lib/title';
import { useBack } from '../../lib/useBack';
import { useAppT } from '../../i18n';

const ACTION_TONE: Record<CustomerImportAction, 'success' | 'primary' | 'neutral' | 'danger'> = {
  create: 'success',
  update: 'primary',
  skip: 'neutral',
  error: 'danger',
};

export function ImportCustomersPage() {
  const t = useAppT();
  const toast = useToast();
  usePageTitle(t('import.title'));
  const back = useBack('/customers', t('nav.customers'));
  const run = useImportCustomers();
  const [file, setFile] = useState<PickedCsv | null>(null);
  const [preview, setPreview] = useState<CustomerImportResultDto | null>(null);
  const [done, setDone] = useState<CustomerImportResultDto | null>(null);
  const [show, setShow] = useState<'problems' | 'all'>('problems');
  const [error, setError] = useState<string | null>(null);

  const step = done ? 2 : preview ? 1 : 0;
  const result = done ?? preview;
  const rows = useMemo(
    () => (result ? (show === 'problems' ? result.rows.filter((r) => r.errors.length || r.warnings.length) : result.rows) : []),
    [result, show],
  );

  const doPreview = async () => {
    if (!file) return;
    setError(null);
    try {
      setPreview(await run.mutateAsync({ csv: file.text, dryRun: true }));
      setShow('problems');
    } catch (err) {
      setError(errorMessage(err, t('common.errorRetry')));
    }
  };
  const doImport = async () => {
    if (!file) return;
    setError(null);
    try {
      const r = await run.mutateAsync({ csv: file.text, dryRun: false });
      setDone(r);
      toast.success(t('import.doneToast', { created: r.summary.create, updated: r.summary.update }));
    } catch (err) {
      setError(errorMessage(err, t('common.errorRetry')));
    }
  };

  const columns: DataTableColumn<CustomerImportRowDto>[] = [
    { id: 'line', header: t('import.col.line'), width: '72px', sortValue: (r) => r.line, cell: (r) => <span className="tabular-nums text-subtle">{r.line}</span> },
    {
      id: 'name',
      header: t('common.name'),
      mobile: 'title',
      cell: (r) => (
        <span className="flex flex-col">
          <span className="font-semibold">{r.displayName ?? '—'}</span>
          {r.externalRef ? <span className="font-mono text-micro text-subtle">HCP {r.externalRef}</span> : null}
        </span>
      ),
    },
    {
      id: 'contact',
      header: t('customers.contact'),
      mobile: 'subtitle',
      cell: (r) => <span className="text-sm">{[r.phone, r.email].filter(Boolean).join(' · ') || '—'}</span>,
    },
    { id: 'address', header: t('common.address'), cell: (r) => <span className="text-sm text-muted">{r.address ?? '—'}</span> },
    {
      id: 'action',
      header: t('import.col.action'),
      mobile: 'meta',
      sortValue: (r) => r.action,
      cell: (r) => (
        <Badge tone={ACTION_TONE[r.action]} size="sm">
          {t(`import.action.${r.action}`)}
        </Badge>
      ),
    },
    {
      id: 'notes',
      header: t('import.col.notes'),
      wrap: true,
      cell: (r) => (
        <span className="grid gap-0.5 text-caption">
          {r.errors.map((e) => (
            <span key={e} className="text-danger">
              {e}
            </span>
          ))}
          {r.warnings.map((w) => (
            <span key={w} className="text-warning">
              {w}
            </span>
          ))}
        </span>
      ),
    },
  ];

  return (
    <>
      <PageHeader back={back} eyebrow="Housecall Pro" title={t('import.title')} subtitle={t('import.subtitle')} />
      <Card padding="md" className="mb-6">
        <Stepper steps={[{ id: 'file', label: t('import.step.file') }, { id: 'preview', label: t('import.step.preview') }, { id: 'done', label: t('import.step.done') }]} current={step} />
      </Card>

      {!result ? (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <Card padding="lg">
            <CardHeader title={t('import.chooseTitle')} description={t('import.chooseBody', { max: CUSTOMER_IMPORT_MAX_ROWS.toLocaleString() })} />
            <CsvPicker label={t('import.title')} value={file} onChange={setFile} maxBytes={10_000_000} />
            {error ? (
              <p role="alert" className="mt-4 rounded-md border border-danger/25 bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
                {error}
              </p>
            ) : null}
            <div className="mt-5 flex justify-end">
              <Button iconLeft={<FileSearch aria-hidden />} disabled={!file} loading={run.isPending} onClick={doPreview}>
                {t('import.preview')}
              </Button>
            </div>
          </Card>
          <Card padding="lg" variant="glass">
            <CardHeader title={t('import.howTitle')} />
            <ol className="grid list-decimal gap-2 pl-5 text-sm text-muted">
              <li>{t('import.how1')}</li>
              <li>{t('import.how2')}</li>
              <li>{t('import.how3')}</li>
            </ol>
            <div className="mt-4 text-caption text-subtle">{t('import.columns')}</div>
            <ul className="mt-2 flex flex-wrap gap-1" aria-label={t('import.columns')}>
              {CUSTOMER_IMPORT_FIELDS.map((f) => (
                <li key={f} className="rounded-xs bg-surface-2 px-1.5 py-0.5 text-caption text-muted">
                  {t(`import.field.${f}`)}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-caption text-subtle">{t('import.columnsHint')}</p>
          </Card>
        </div>
      ) : (
        <div className="grid gap-6">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <SummaryTile icon={<PlusCircle aria-hidden />} tone="success" label={t('import.action.create')} value={result.summary.create} />
            <SummaryTile icon={<RefreshCw aria-hidden />} tone="primary" label={t('import.action.update')} value={result.summary.update} />
            <SummaryTile icon={<SkipForward aria-hidden />} tone="neutral" label={t('import.action.skip')} value={result.summary.skip} />
            <SummaryTile icon={<CircleAlert aria-hidden />} tone="danger" label={t('import.action.error')} value={result.summary.error} />
          </div>
          {done ? (
            <Card padding="lg" className="border-success/30">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                <CheckCircle2 aria-hidden className="size-10 text-success" />
                <div className="flex-1">
                  <div className="font-display text-heading">{t('import.doneTitle')}</div>
                  <p className="text-sm text-muted">{t('import.doneBody', { total: done.totalRows })}</p>
                </div>
                <LinkButton to="/customers">{t('nav.customers')}</LinkButton>
              </div>
            </Card>
          ) : (
            <Card padding="lg" variant="glass">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
                <div className="flex-1">
                  <div className="font-display text-heading">{t('import.readyTitle', { total: result.totalRows })}</div>
                  <p className="text-sm text-muted">{result.summary.error ? t('import.readyErrors', { count: result.summary.error }) : t('import.readyBody')}</p>
                  {result.ignoredColumns.length ? (
                    <p className="mt-1 flex items-center gap-1.5 text-caption text-warning">
                      <TriangleAlert aria-hidden className="size-3.5" />
                      {t('import.ignored', { columns: result.ignoredColumns.join(', ') })}
                    </p>
                  ) : null}
                </div>
                <div className="flex flex-col-reverse gap-2 sm:flex-row">
                  <Button
                    variant="outline"
                    onClick={() => {
                      setPreview(null);
                      setFile(null);
                    }}
                  >
                    {t('import.otherFile')}
                  </Button>
                  <Button loading={run.isPending} onClick={doImport} disabled={!result.summary.create && !result.summary.update}>
                    {t('import.run', { count: result.summary.create + result.summary.update })}
                  </Button>
                </div>
              </div>
              {error ? (
                <p role="alert" className="mt-3 rounded-md border border-danger/25 bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
                  {error}
                </p>
              ) : null}
            </Card>
          )}
          <Card padding="md">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-heading">{t('import.rows')}</h2>
              <SegmentedControl
                aria-label={t('import.rows')}
                size="sm"
                value={show}
                onChange={setShow}
                options={[
                  { value: 'problems', label: t('import.showProblems') },
                  { value: 'all', label: t('import.showAll') },
                ]}
              />
            </div>
            <DataTable
              caption={t('import.rows')}
              columns={columns}
              rows={rows.slice(0, 500)}
              getRowKey={(r) => String(r.line)}
              empty={<p className="p-6 text-center text-sm text-muted">{t('import.noProblems')}</p>}
            />
            {rows.length > 500 ? <p className="mt-3 text-caption text-subtle">{t('import.firstRows', { count: 500 })}</p> : null}
          </Card>
        </div>
      )}
    </>
  );
}

function SummaryTile({ icon, tone, label, value }: { icon: React.ReactNode; tone: 'success' | 'primary' | 'neutral' | 'danger'; label: string; value: number }) {
  const cls = { success: 'bg-success/12 text-success', primary: 'bg-primary/12 text-primary', neutral: 'bg-fg/6 text-muted', danger: 'bg-danger/12 text-danger' }[tone];
  return (
    <Card padding="md" className="flex items-center gap-3">
      <span className={`grid size-11 place-items-center rounded-[12px] [&_svg]:size-5 ${cls}`}>{icon}</span>
      <div>
        <div className="font-display text-2xl tabular-nums">{value.toLocaleString()}</div>
        <div className="text-caption text-subtle">{label}</div>
      </div>
    </Card>
  );
}
