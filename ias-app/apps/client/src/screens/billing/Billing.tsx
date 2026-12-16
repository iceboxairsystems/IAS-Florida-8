import { Link, useSearchParams } from 'react-router';
import { ClipboardSignature, CreditCard, History, Receipt, ShieldCheck } from 'lucide-react';
import { estimateListAmount, type EstimateSummaryDto, type InvoiceSummaryDto } from '@ias/shared';
import {
  Card,
  EmptyState,
  LoadMore,
  MoneyText,
  Skeleton,
  StatusPill,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  buttonClasses,
  useFormatters,
  useNow,
} from '@ias/ui';
import { useInvoices } from '../../api/billing';
import { useEstimates } from '../../api/estimates';
import { IconTile } from '../../components/IconTile';
import { LinkRow, RowList } from '../../components/LinkRow';
import { AnimatedMoney } from '../../components/motion/AnimatedMoney';
import { FadeUp } from '../../components/motion/Reveal';
import { Page } from '../../components/Page';
import { CardSkeletons, LoadError } from '../../components/QueryState';
import {
  billState,
  daysUntil,
  estimateAwaitsDecision,
  isPayable,
  sortBills,
  totalOwedCents,
} from '../../lib/billing';
import { useAppT } from '../../i18n';

const TABS = ['bills', 'estimates'] as const;
type TabId = (typeof TABS)[number];

export function BillingScreen() {
  const t = useAppT();
  const f = useFormatters();
  const now = useNow();
  const [params, setParams] = useSearchParams();
  const invoices = useInvoices();
  const estimates = useEstimates();
  const waiting = estimates.items.filter((e) => estimateAwaitsDecision(e, now));
  const raw = params.get('tab');
  const defaultTab: TabId =
    waiting.length && !invoices.items.some(isPayable) ? 'estimates' : 'bills';
  const tab: TabId = (TABS as readonly string[]).includes(raw ?? '') ? (raw as TabId) : defaultTab;
  const bills = sortBills(invoices.items);
  const unpaid = bills.filter(isPayable);
  const owed = totalOwedCents(unpaid);
  // "Your receipts are below" only when the receipts really are below (Invoices tab with something in it).
  const receiptsBelow = tab === 'bills' && bills.length > 0;

  return (
    <Page title={t('billing.title')} subtitle={t('billing.subtitle')} width="medium">
      <div className="mb-6 grid gap-3 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <FadeUp className={owed > 0 ? 'aura-sunset' : 'aura-mint'}>
          <Card
            variant={owed > 0 ? 'featured' : 'glass'}
            padding="lg"
            className="surface-lift overflow-hidden"
          >
            {invoices.isPending ? (
              <div className="flex h-20 flex-col justify-center gap-3" aria-busy="true">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-10 w-40" />
              </div>
            ) : owed > 0 ? (
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <div className="eyebrow text-accent">{t('billing.owed')}</div>
                  <AnimatedMoney cents={owed} size="display" className="mt-2" />
                </div>
                <Link
                  to={
                    unpaid.length === 1
                      ? `/invoices/${unpaid[0]!.id}/pay`
                      : `/invoices/${unpaid[0]!.id}`
                  }
                  className={buttonClasses({ size: 'lg' })}
                >
                  {unpaid.length === 1
                    ? t('bill.pay', { amount: f.money(owed) })
                    : t('bill.payNow')}
                </Link>
              </div>
            ) : (
              <div className="flex items-center gap-4">
                <IconTile tone="mint" size="lg">
                  <ShieldCheck aria-hidden />
                </IconTile>
                <div>
                  <p className="font-display text-[1.375rem] font-normal text-fg">
                    {t('billing.allPaid')}
                  </p>
                  <p className="text-sm text-muted">
                    {receiptsBelow ? t('billing.allPaidBody') : t('billing.allPaidQuiet')}
                  </p>
                </div>
              </div>
            )}
          </Card>
        </FadeUp>
        <RowList className="self-start">
          <LinkRow
            to="/payment-methods"
            title={t('billing.paymentMethods')}
            leading={
              <IconTile tone="violet" size="sm">
                <CreditCard aria-hidden />
              </IconTile>
            }
          />
          <LinkRow
            to="/payments"
            title={t('billing.history')}
            leading={
              <IconTile tone="slate" size="sm">
                <History aria-hidden />
              </IconTile>
            }
          />
        </RowList>
      </div>

      <Tabs value={tab} onValueChange={(value) => setParams({ tab: value }, { replace: true })}>
        <TabList aria-label={t('billing.title')}>
          <Tab value="bills" count={unpaid.length || undefined}>
            {t('billing.tab.bills')}
          </Tab>
          <Tab value="estimates" count={waiting.length || undefined}>
            {t('billing.tab.estimates')}
          </Tab>
        </TabList>
        <TabPanel value="bills">
          {invoices.isPending ? (
            <CardSkeletons count={3} itemClassName="h-20" />
          ) : invoices.isError ? (
            <LoadError
              error={invoices.error}
              onRetry={() => void invoices.refetch()}
              retrying={invoices.isFetching}
            />
          ) : bills.length === 0 ? (
            <EmptyState
              icon={Receipt}
              title={t('billing.empty.bills.title')}
              description={t('billing.empty.bills.body')}
            />
          ) : (
            <>
              <RowList label={t('billing.tab.bills')}>
                {bills.map((bill) => (
                  <BillRow key={bill.id} bill={bill} />
                ))}
              </RowList>
              {invoices.hasNextPage ? (
                <LoadMore
                  hasMore
                  onLoadMore={() => void invoices.fetchNextPage()}
                  loading={invoices.isFetchingNextPage}
                />
              ) : null}
            </>
          )}
        </TabPanel>
        <TabPanel value="estimates">
          {estimates.isPending ? (
            <CardSkeletons count={2} itemClassName="h-20" />
          ) : estimates.isError ? (
            <LoadError
              error={estimates.error}
              onRetry={() => void estimates.refetch()}
              retrying={estimates.isFetching}
            />
          ) : estimates.items.length === 0 ? (
            <EmptyState
              icon={ClipboardSignature}
              title={t('billing.empty.estimates.title')}
              description={t('billing.empty.estimates.body')}
            />
          ) : (
            <>
              <RowList label={t('billing.tab.estimates')}>
                {estimates.items.map((estimate) => (
                  <EstimateRow key={estimate.id} estimate={estimate} now={now} />
                ))}
              </RowList>
              {estimates.hasNextPage ? (
                <LoadMore
                  hasMore
                  onLoadMore={() => void estimates.fetchNextPage()}
                  loading={estimates.isFetchingNextPage}
                />
              ) : null}
            </>
          )}
        </TabPanel>
      </Tabs>
    </Page>
  );
}

function BillRow({ bill }: { bill: InvoiceSummaryDto }) {
  const t = useAppT();
  const f = useFormatters();
  const state = billState(bill);
  const subtitle =
    state === 'paid' && bill.paidAt
      ? t('bill.paidOn', { date: f.date(bill.paidAt, 'medium') })
      : state === 'overdue' && bill.dueAt
        ? t('bill.overdue', { date: f.date(bill.dueAt, 'medium') })
        : bill.dueAt && isPayable(bill)
          ? t('bill.dueOn', { date: f.date(bill.dueAt, 'medium') })
          : bill.issuedAt
            ? t('bill.issuedOn', { date: f.date(bill.issuedAt, 'medium') })
            : '';
  return (
    <LinkRow
      to={`/invoices/${bill.id}`}
      leading={
        <IconTile tone={isPayable(bill) ? 'sunset' : 'slate'} size="sm">
          <Receipt aria-hidden />
        </IconTile>
      }
      title={bill.numberLabel}
      subtitle={<span className={state === 'overdue' ? 'text-danger' : undefined}>{subtitle}</span>}
      meta={
        <>
          <MoneyText
            cents={isPayable(bill) ? bill.balanceCents : bill.totalCents}
            strong
            tone={isPayable(bill) ? 'default' : 'muted'}
          />
          <StatusPill kind="invoice" status={bill.status} size="sm" />
        </>
      }
    />
  );
}

function EstimateRow({ estimate, now }: { estimate: EstimateSummaryDto; now: Date }) {
  const t = useAppT();
  const f = useFormatters();
  const waiting = estimateAwaitsDecision(estimate, now);
  // The same amount the estimate shows (fees, membership discounts and tax included); a subtotal only
  // when no total is known, and then it says so.
  const shown = estimateListAmount(estimate);
  const money = f.money(shown.cents);
  const amount = shown.subtotal
    ? t(shown.from ? 'estimate.subtotalFrom' : 'estimate.subtotal', { amount: money })
    : shown.from
      ? t('estimate.from', { amount: money })
      : money;
  const days = estimate.validUntil ? daysUntil(estimate.validUntil, now) : null;
  return (
    <LinkRow
      to={`/estimates/${estimate.id}`}
      leading={
        <IconTile tone={waiting ? 'violet' : 'slate'} size="sm">
          <ClipboardSignature aria-hidden />
        </IconTile>
      }
      title={estimate.title}
      subtitle={
        waiting && days !== null
          ? `${estimate.numberLabel} · ${days <= 1 ? t('estimate.lastDay') : t('estimate.daysLeft', { days })}`
          : `${estimate.numberLabel}${estimate.optionCount > 1 ? ` · ${t('estimate.optionsCount', { count: estimate.optionCount })}` : ''}`
      }
      meta={
        <>
          <span className="font-semibold text-fg tabular-nums">{amount}</span>
          <StatusPill kind="estimate" status={estimate.status} size="sm" />
        </>
      }
    />
  );
}
