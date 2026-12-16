import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CalendarX2, CircleDollarSign, Download, FileCheck2, FileSpreadsheet, Hourglass, Receipt, Snowflake, Wrench } from 'lucide-react';
import {
  Button,
  Card,
  CardHeader,
  DateInput,
  EmptyState,
  ErrorState,
  PageHeader,
  SegmentedControl,
  Skeleton,
  StatCard,
  useFormatters,
  useToast,
} from '@ias/ui';
import { REPORT_EXPORT_DATASETS, type ReportExportDataset, type ReportSummaryDto } from '@ias/shared';
import { BarList, Donut, type ChartTone } from '../../components/Charts';
import { api } from '../../lib/api';
import { downloadApiFile } from '../../lib/files';
import { AnimatedNumber, Stagger, StaggerItem } from '../../lib/motion';
import { presetRange } from '../../lib/ranges';
import { todayLocal } from '../../lib/time';
import { usePageTitle } from '../../lib/title';
import { useAppT, usePlural } from '../../i18n';

const METHOD_TONE: Record<string, ChartTone> = { card: 'primary', us_bank_account: 'info', cash: 'success', check: 'violet', other: 'neutral' };
/** Equal-height KPI tiles that keep their size while loading (no layout shift). */
const KPI = 'h-full w-full min-h-[9.5rem]';

export function ReportsPage() {
  const t = useAppT();
  const p = usePlural();
  const f = useFormatters();
  const toast = useToast();
  usePageTitle(t('nav.reports'));
  const [params, setParams] = useSearchParams();
  const today = todayLocal();
  const preset = (['month', 'last_month', '30d', 'year', 'custom'] as const).find((x) => x === params.get('range')) ?? 'month';
  const range = preset === 'custom' ? { from: params.get('from') ?? presetRange('month', today).from, to: params.get('to') ?? today } : presetRange(preset, today);
  const [exporting, setExporting] = useState<string | null>(null);
  // From after To: nothing is fetched (the API would answer 400); the page says so instead of loading forever.
  const invalidRange = range.from > range.to;

  const summary = useQuery({
    queryKey: ['reports', 'summary', range.from, range.to],
    queryFn: () => api.get<ReportSummaryDto>('/team/reports/summary', range),
    placeholderData: keepPreviousData,
    enabled: !invalidRange,
  });
  const d = summary.data;
  const money = (v: number) => f.money(Math.round(v));

  const exportCsv = async (dataset: ReportExportDataset) => {
    setExporting(dataset);
    try {
      await downloadApiFile(`/team/reports/export/${dataset}`, `ias-${dataset}-${range.from}_${range.to}.csv`, dataset === 'customers' || dataset === 'pricebook' ? {} : range);
    } catch {
      toast.error(t('common.errorRetry'));
    } finally {
      setExporting(null);
    }
  };

  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };

  return (
    <>
      <PageHeader title={t('nav.reports')} subtitle={t('reports.subtitle')}>
        <div className="flex min-w-0 flex-col gap-3 lg:flex-row lg:items-end">
          <div className="scrollbar-none -mx-4 max-w-[100vw] overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <SegmentedControl
            aria-label={t('reports.range')}
            value={preset}
            onChange={(v) => set({ range: v === 'month' ? null : v, ...(v === 'custom' ? { from: range.from, to: range.to } : { from: null, to: null }) })}
            options={[
              { value: 'month', label: t('reports.thisMonth') },
              { value: 'last_month', label: t('reports.lastMonth') },
              { value: '30d', label: t('reports.last30') },
              { value: 'year', label: t('reports.thisYear') },
              { value: 'custom', label: t('reports.custom') },
            ]}
          />
          </div>
          {preset === 'custom' ? (
            <div className="flex gap-2">
              <DateInput label={t('common.from')} size="sm" value={range.from} onChange={(v) => set({ from: v })} wrapperClassName="w-44" error={invalidRange ? t('reports.invalidRange') : undefined} />
              <DateInput label={t('common.to')} size="sm" value={range.to} onChange={(v) => set({ to: v })} wrapperClassName="w-44" aria-invalid={invalidRange || undefined} />
            </div>
          ) : (
            <span className="text-sm text-muted lg:pb-3">
              {f.date(`${range.from}T17:00:00Z`, 'medium')} – {f.date(`${range.to}T17:00:00Z`, 'medium')}
            </span>
          )}
        </div>
      </PageHeader>

      {invalidRange && !d ? (
        <Card padding="lg">
          <EmptyState icon={CalendarX2} title={t('reports.invalidRange')} description={t('reports.invalidRangeBody')} />
        </Card>
      ) : summary.isError && !d ? (
        <ErrorState onRetry={() => void summary.refetch()} />
      ) : (
        <div className={(summary.isFetching || invalidRange) && d ? 'opacity-80 transition-opacity' : ''}>
          <Stagger className="ias-kpi grid grid-cols-2 gap-3 lg:grid-cols-3 lg:gap-4 2xl:grid-cols-6">
            <StaggerItem className="min-w-0">
              <StatCard label={t('reports.invoiced')} value={<AnimatedNumber value={d?.invoiced.totalCents ?? 0} format={money} />} icon={Receipt} iconTone="ice" hint={d ? p('invoices.count', d.invoiced.count) : undefined} loading={!d} className={KPI} />
            </StaggerItem>
            <StaggerItem className="min-w-0">
              <StatCard label={t('reports.collected')} value={<AnimatedNumber value={d?.collected.totalCents ?? 0} format={money} />} icon={CircleDollarSign} iconTone="mint" hint={d ? p('reports.payments', d.collected.count) : undefined} loading={!d} className={KPI} />
            </StaggerItem>
            <StaggerItem className="min-w-0">
              <StatCard label={t('reports.outstanding')} value={<AnimatedNumber value={d?.outstanding.balanceCents ?? 0} format={money} />} icon={Hourglass} iconTone="sunset" hint={d ? p('invoices.count', d.outstanding.count) : undefined} loading={!d} className={KPI} />
            </StaggerItem>
            <StaggerItem className="min-w-0">
              <StatCard label={t('reports.jobsDone')} value={<AnimatedNumber value={d?.jobs.completed ?? 0} />} icon={Wrench} iconTone="indigo" hint={t('reports.jobsDoneHint')} loading={!d} className={KPI} />
            </StaggerItem>
            <StaggerItem className="min-w-0">
              <StatCard
                label={t('reports.conversion')}
                value={<AnimatedNumber value={(d?.estimates.conversionRateBps ?? 0) / 100} format={(v) => f.percent(Math.round(v) / 100)} />}
                icon={FileCheck2}
                iconTone="violet"
                hint={d ? t('reports.conversionHint', { approved: d.estimates.approved, sent: d.estimates.sent }) : undefined}
                loading={!d}
                className={KPI}
              />
            </StaggerItem>
            <StaggerItem className="min-w-0">
              <StatCard label={t('reports.mrr')} value={<AnimatedNumber value={d?.memberships.mrrCents ?? 0} format={money} />} icon={Snowflake} iconTone="gold" hint={d ? p('reports.activeMembers', d.memberships.active) : undefined} loading={!d} className={KPI} />
            </StaggerItem>
          </Stagger>

          {!d ? (
            <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-2">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-72 rounded-xl" />
              ))}
            </div>
          ) : (
            <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-2 2xl:grid-cols-3">
              <Card padding="lg">
                <CardHeader title={t('reports.collectedByMethod')} description={t('reports.netOfRefunds')} />
                <BarList
                  empty={t('reports.noData')}
                  data={d.collected.byMethod.map((m) => ({
                    id: m.method,
                    label: t(`payment.method.${m.method}`),
                    value: m.amountCents,
                    display: f.money(m.amountCents),
                    tone: METHOD_TONE[m.method] ?? 'neutral',
                    sub: p('reports.payments', m.count),
                  }))}
                />
              </Card>

              <Card padding="lg">
                <CardHeader title={t('reports.invoicedBreakdown')} />
                <Donut
                  label={t('reports.invoicedBreakdown')}
                  center={f.money(d.invoiced.totalCents)}
                  centerSub={t('common.total')}
                  data={[
                    { id: 'items', label: t('invoices.items'), value: d.invoiced.itemsCents, display: f.money(d.invoiced.itemsCents), tone: 'primary' },
                    { id: 'fees', label: t('invoices.fees'), value: d.invoiced.feesCents, display: f.money(d.invoiced.feesCents), tone: 'accent' },
                    { id: 'tax', label: t('reports.tax'), value: d.invoiced.taxCents, display: f.money(d.invoiced.taxCents), tone: 'violet' },
                    { id: 'discounts', label: t('invoices.discounts'), value: 0, display: `−${f.money(d.invoiced.discountCents)}`, tone: 'success' },
                  ]}
                />
              </Card>

              <Card padding="lg">
                <CardHeader title={t('reports.aging')} description={t('reports.agingHint')} />
                <BarList
                  empty={t('invoices.allPaid')}
                  data={d.outstanding.aging.map((a, i) => ({
                    id: a.bucket,
                    label: t(`reports.aging.${a.bucket}`),
                    value: a.balanceCents,
                    display: f.money(a.balanceCents),
                    tone: (['primary', 'warning', 'accent', 'danger'] as const)[i] ?? 'danger',
                    sub: p('invoices.count', a.count),
                  }))}
                />
              </Card>

              <Card padding="lg">
                <CardHeader title={t('reports.jobsByType')} />
                <BarList
                  empty={t('reports.noData')}
                  data={[...d.jobs.byType]
                    .sort((a, b) => b.count - a.count)
                    .map((j) => ({ id: j.type, label: t(`jobs.type.${j.type}`), value: j.count, display: j.count, tone: 'primary' as const }))}
                />
              </Card>

              <Card padding="lg">
                <CardHeader title={t('reports.jobsByTech')} />
                <BarList
                  empty={t('reports.noData')}
                  data={[...d.jobs.byTechnician]
                    .sort((a, b) => b.count - a.count)
                    .map((j, i) => ({ id: j.staffUserId, label: j.name, value: j.count, display: j.count, tone: (['accent', 'primary', 'success', 'violet'] as const)[i % 4] }))}
                />
              </Card>

              <Card padding="lg">
                <CardHeader title={t('reports.estimates')} description={t('reports.estimatesHint', { value: f.money(d.estimates.approvedValueCents) })} />
                <Donut
                  label={t('reports.estimates')}
                  center={f.percent(d.estimates.conversionRateBps / 10000)}
                  centerSub={t('reports.converted')}
                  data={[
                    { id: 'approved', label: t('status.estimate.approved'), value: d.estimates.approved, tone: 'success' },
                    { id: 'declined', label: t('status.estimate.declined'), value: d.estimates.declined, tone: 'danger' },
                    { id: 'waiting', label: t('reports.waiting'), value: Math.max(0, d.estimates.sent - d.estimates.approved - d.estimates.declined), tone: 'neutral' },
                  ]}
                />
              </Card>

              <Card padding="lg" className="lg:col-span-2 2xl:col-span-1">
                <CardHeader title={t('nav.memberships')} description={t('reports.mrrHint')} />
                <Donut
                  label={t('nav.memberships')}
                  center={d.memberships.active}
                  centerSub={t('reports.active')}
                  data={d.memberships.byPlan.map((m) => ({
                    id: m.plan,
                    label: t(`membership.${m.plan}`),
                    value: m.active,
                    display: `${m.active} · ${f.money(m.mrrCents)}${t('membership.perMonth')}`,
                    tone: m.plan === 'glacier' ? 'warning' : 'primary',
                  }))}
                />
              </Card>
            </div>
          )}
        </div>
      )}

      <Card padding="lg" className="mt-6">
        <CardHeader icon={<FileSpreadsheet aria-hidden className="size-5 text-success" />} title={t('reports.exports')} description={t('reports.exportsHint')} />
        <div className="flex flex-wrap gap-2">
          {REPORT_EXPORT_DATASETS.map((dataset) => (
            <Button key={dataset} variant="outline" size="sm" iconLeft={<Download aria-hidden />} loading={exporting === dataset} onClick={() => void exportCsv(dataset)}>
              {t(`reports.dataset.${dataset}`)}
            </Button>
          ))}
        </div>
      </Card>
    </>
  );
}
