import { useState } from 'react';
import { useParams } from 'react-router';
import {
  Banknote,
  Ban,
  CircleDollarSign,
  CreditCard,
  FileDown,
  FileText,
  Lock,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Sparkles,
  Stamp,
  TrendingUp,
  Wrench,
} from 'lucide-react';
import {
  AddressLink,
  Badge,
  Button,
  Card,
  CardHeader,
  Dialog,
  ErrorState,
  Input,
  MoneyText,
  PageHeader,
  Select,
  Skeleton,
  StatusPill,
  Switch,
  Textarea,
  useFormatters,
  useToast,
} from '@ias/ui';
import {
  APPLIED_RULE_LABELS,
  AUTOMATIC_LINE_LABELS,
  OFFLINE_PAYMENT_METHODS,
  type InvoiceDto,
  type OfflinePaymentMethod,
  type TeamPaymentDto,
} from '@ias/shared';
import { CollectPaymentDialog } from '../../features/payments';
import { useInvoice, useInvoiceActions, useInvoicePayments, useRefund } from '../../api/invoices';
import { useWho } from '../../auth/AuthProvider';
import { hasPermission } from '../../auth/logic';
import { LinkButton } from '../../components/LinkButton';
import { errorMessage, isNotFound } from '../../lib/errors';
import { usePdfOpener } from '../../lib/signedUrls';
import { bpsToPercentText, centsToInput, parseCentsInput } from '../../lib/money';
import { usePageTitle } from '../../lib/title';
import { useBack } from '../../lib/useBack';
import { NotFoundPage } from '../../shell/guards';
import { useAppT, useLocalized } from '../../i18n';

export function InvoiceDetailPage() {
  const { id = '' } = useParams();
  const t = useAppT();
  const invoice = useInvoice(id);
  const back = useBack('/invoices', t('nav.invoices'));
  usePageTitle(invoice.data ? `${invoice.data.numberLabel} · ${invoice.data.customer.displayName}` : t('nav.invoices'));
  if (invoice.isError && isNotFound(invoice.error)) return <NotFoundPage />;
  if (invoice.isError && !invoice.data)
    return (
      <>
        <PageHeader back={back} title={t('nav.invoices')} />
        <ErrorState onRetry={() => void invoice.refetch()} />
      </>
    );
  if (!invoice.data)
    return (
      <>
        <PageHeader back={back} title={<Skeleton className="h-9 w-64" />} />
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Skeleton className="h-[520px] rounded-xl" />
          <Skeleton className="h-72 rounded-xl" />
        </div>
      </>
    );
  return <InvoiceView invoice={invoice.data} back={back} />;
}

type DialogKind = 'reprice' | 'void' | 'offline' | 'collect' | null;

function InvoiceView({ invoice: inv, back }: { invoice: InvoiceDto; back: ReturnType<typeof useBack> }) {
  const t = useAppT();
  const f = useFormatters();
  const L = useLocalized();
  const toast = useToast();
  const who = useWho();
  const owner = hasPermission(who, 'costs.view');
  const canWrite = hasPermission(who, 'invoices.write');
  const actions = useInvoiceActions(inv.id);
  const payments = useInvoicePayments(inv.id);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [refunding, setRefunding] = useState<TeamPaymentDto | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const pdfLink = usePdfOpener({ kind: 'invoice_pdf', id: inv.id, lang: inv.customer.language });
  const payable = inv.status === 'open' || inv.status === 'partially_paid';
  // Issuing a $0 draft would mark it paid at once and text the customer a "pay now" link for nothing.
  const nothingToBill = inv.status === 'draft' && (inv.totalCents <= 0 || inv.lines.length === 0);
  const sortedLines = [...inv.lines].sort((a, b) => a.sortOrder - b.sortOrder);

  const run = async (fn: () => Promise<unknown>, success: string) => {
    try {
      await fn();
      toast.success(success);
    } catch (err) {
      toast.error(errorMessage(err, t('common.errorRetry')));
    }
  };

  const pdf = async () => {
    setPdfBusy(true);
    try {
      await pdfLink.open();
    } catch {
      toast.error(t('common.errorRetry'));
    } finally {
      setPdfBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        back={back}
        eyebrow={inv.numberLabel}
        title={inv.customer.displayName}
        meta={
          <>
            <StatusPill kind="invoice" status={inv.status} />
            {inv.overdue ? <Badge tone="danger">{t('invoices.overdue')}</Badge> : null}
          </>
        }
        actions={
          <>
            <Button variant="ghost" iconLeft={<FileDown aria-hidden />} onClick={pdf} loading={pdfBusy}>
              PDF
            </Button>
            {inv.status === 'draft' && canWrite ? (
              <>
                <Button variant="outline" iconLeft={<SlidersHorizontal aria-hidden />} onClick={() => setDialog('reprice')}>
                  {t('invoices.reprice')}
                </Button>
                {nothingToBill ? null : (
                  <Button iconLeft={<Stamp aria-hidden />} loading={actions.issue.isPending} onClick={() => run(() => actions.issue.mutateAsync(), t('invoices.issued'))}>
                    {t('invoices.issue')}
                  </Button>
                )}
              </>
            ) : null}
            {payable ? (
              <>
                {canWrite ? (
                  <Button variant="outline" iconLeft={<Send aria-hidden />} loading={actions.send.isPending} onClick={() => run(() => actions.send.mutateAsync(), t('invoices.sent'))}>
                    {inv.lastSentAt ? t('invoices.resend') : t('invoices.send')}
                  </Button>
                ) : null}
                {hasPermission(who, 'payments.record_offline') ? (
                  <Button variant="outline" iconLeft={<Banknote aria-hidden />} onClick={() => setDialog('offline')}>
                    {t('invoices.recordCash')}
                  </Button>
                ) : null}
                {hasPermission(who, 'payments.collect') ? (
                  <Button iconLeft={<CreditCard aria-hidden />} onClick={() => setDialog('collect')}>
                    {t('invoices.collect')}
                  </Button>
                ) : null}
              </>
            ) : null}
          </>
        }
      />

      {nothingToBill ? (
        <p role="status" className="mb-5 flex items-start gap-2.5 rounded-lg border border-warning/30 bg-warning/8 px-4 py-3 text-sm text-fg">
          <Ban aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
          {t('invoices.nothingToBill')}
        </p>
      ) : null}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-6">
          <Card padding="none" className="overflow-hidden">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border p-5 sm:p-6">
              <div>
                <div className="eyebrow text-subtle">{t('invoices.billTo')}</div>
                <div className="mt-1 font-semibold">{inv.customer.companyName ?? inv.customer.displayName}</div>
                {inv.property ? <AddressLink address={inv.property} multiline className="min-h-11 text-sm" /> : null}
              </div>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
                <dt className="text-subtle">{t('invoices.col.issued')}</dt>
                <dd className="text-right font-semibold tabular-nums">{inv.issuedAt ? f.date(inv.issuedAt, 'medium') : '—'}</dd>
                <dt className="text-subtle">{t('invoices.col.due')}</dt>
                <dd className="text-right font-semibold tabular-nums">{inv.dueAt ? f.date(inv.dueAt, 'medium') : '—'}</dd>
                {inv.paidAt ? (
                  <>
                    <dt className="text-subtle">{t('status.invoice.paid')}</dt>
                    <dd className="text-right font-semibold tabular-nums">{f.date(inv.paidAt, 'medium')}</dd>
                  </>
                ) : null}
              </dl>
            </div>

            {/* Lines: stacked on phones (no sideways scrolling), a table from the sm breakpoint. */}
            <ul className="divide-y divide-border border-y border-border sm:hidden" aria-label={t('invoices.lines')}>
              {sortedLines.map((line) => {
                const auto = AUTOMATIC_LINE_LABELS[line.kind];
                return (
                  <li key={line.id} className={`px-5 py-3 text-sm ${line.automatic ? 'bg-primary/[0.04]' : ''}`}>
                    <div className="flex items-start justify-between gap-3">
                      <span className="min-w-0 font-medium break-words">{auto && line.automatic ? L(auto) : line.description}</span>
                      <MoneyText cents={line.amountCents} strong className="shrink-0" />
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-subtle">
                      <span className="tabular-nums">
                        {line.quantity} × <MoneyText cents={line.kind.includes('discount') ? -line.unitPriceCents : line.unitPriceCents} tone="muted" size="sm" />
                      </span>
                      {owner && line.unitCostCents != null ? (
                        <span>
                          {t('invoices.col.cost')} <MoneyText cents={line.unitCostCents} tone="muted" size="sm" />
                        </span>
                      ) : null}
                      {line.automatic ? (
                        <Badge size="sm" tone="primary" icon={Sparkles}>
                          {t('invoices.automatic')}
                        </Badge>
                      ) : null}
                      {line.taxable ? <span>{t('invoices.taxable')}</span> : null}
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="hidden sm:block">
              <table className="w-full text-sm">
                <caption className="sr-only">{t('invoices.lines')}</caption>
                <thead>
                  <tr className="border-b border-border text-left text-caption text-subtle">
                    <th scope="col" className="px-5 py-2.5 font-semibold sm:px-6">
                      {t('invoices.col.description')}
                    </th>
                    <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                      {t('invoices.col.qty')}
                    </th>
                    <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                      {t('invoices.col.price')}
                    </th>
                    {owner ? (
                      <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                        {t('invoices.col.cost')}
                      </th>
                    ) : null}
                    <th scope="col" className="px-5 py-2.5 text-right font-semibold sm:px-6">
                      {t('common.amount')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {sortedLines.map((line) => {
                      const auto = AUTOMATIC_LINE_LABELS[line.kind];
                      return (
                        <tr key={line.id} className={line.automatic ? 'bg-primary/[0.04]' : undefined}>
                          <td className="px-5 py-3 sm:px-6">
                            <div className="font-medium">{auto && line.automatic ? L(auto) : line.description}</div>
                            <div className="mt-0.5 flex flex-wrap gap-1.5">
                              {line.automatic ? (
                                <Badge size="sm" tone="primary" icon={Sparkles}>
                                  {t('invoices.automatic')}
                                </Badge>
                              ) : null}
                              {line.taxable ? <span className="text-caption text-subtle">{t('invoices.taxable')}</span> : null}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-right tabular-nums">{line.quantity}</td>
                          <td className="px-3 py-3 text-right">
                            <MoneyText cents={line.kind.includes('discount') ? -line.unitPriceCents : line.unitPriceCents} tone="muted" />
                          </td>
                          {owner ? (
                            <td className="px-3 py-3 text-right">
                              {line.unitCostCents != null ? <MoneyText cents={line.unitCostCents} tone="muted" /> : <span className="text-subtle">—</span>}
                            </td>
                          ) : null}
                          <td className="px-5 py-3 text-right sm:px-6">
                            <MoneyText cents={line.amountCents} strong />
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>

            {/* Totals */}
            <div className="grid gap-6 border-t border-border p-5 sm:p-6 md:grid-cols-[minmax(0,1fr)_300px]">
              <div className="min-w-0">
                {inv.appliedRules.length ? (
                  <>
                    <div className="eyebrow mb-2 text-subtle">{t('invoices.rules')}</div>
                    <ul className="flex flex-wrap gap-2">
                      {inv.appliedRules.map((rule) => (
                        <li key={rule.code} className="max-w-full">
                          {/* Long rule names ("No diagnostic charge — work approved · $105.93") wrap on phones instead of running off the card. */}
                          <Badge
                            tone={rule.code.includes('waived') || rule.code.includes('discount') ? 'success' : 'primary'}
                            className="h-auto py-1 text-left whitespace-normal [&>span]:overflow-visible [&>span]:whitespace-normal"
                          >
                            {L(APPLIED_RULE_LABELS[rule.code])}
                            {rule.amountCents ? ` · ${f.money(Math.abs(rule.amountCents))}` : ''}
                          </Badge>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : null}
                {inv.customerNote ? <p className="mt-4 text-sm whitespace-pre-line text-muted">{inv.customerNote}</p> : null}
                {inv.status === 'void' ? (
                  <p className="mt-4 rounded-md border border-border bg-surface-2/60 px-3 py-2 text-sm text-muted">
                    {t('invoices.voidedOn', { date: inv.voidedAt ? f.date(inv.voidedAt, 'medium') : '' })} {inv.voidReason ? `· ${inv.voidReason}` : ''}
                  </p>
                ) : null}
              </div>
              <dl className="grid gap-2 text-sm">
                <Row label={t('invoices.items')} cents={inv.itemsCents} />
                {inv.feesCents ? <Row label={t('invoices.fees')} cents={inv.feesCents} /> : null}
                {inv.discountCents ? <Row label={t('invoices.discounts')} cents={-inv.discountCents} /> : null}
                <Row label={t('invoices.tax', { rate: bpsToPercentText(inv.taxRateBps) })} cents={inv.taxCents} />
                <div className="my-1 border-t border-border" />
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="font-semibold">{t('common.total')}</dt>
                  <dd>
                    <MoneyText cents={inv.totalCents} size="lg" strong />
                  </dd>
                </div>
                {inv.amountPaidCents ? <Row label={t('invoices.paid')} cents={-inv.amountPaidCents} /> : null}
                <div className="flex items-baseline justify-between gap-3 rounded-md bg-accent/10 px-3 py-2">
                  <dt className="font-semibold">{t('common.balance')}</dt>
                  <dd>
                    <MoneyText cents={inv.balanceCents} size="lg" strong tone={inv.balanceCents > 0 ? 'accent' : 'success'} />
                  </dd>
                </div>
              </dl>
            </div>
          </Card>

          {owner && inv.costCents != null ? (
            <Card padding="lg" className="border-violet/30">
              <CardHeader
                icon={<TrendingUp aria-hidden className="size-5 text-violet" />}
                title={t('invoices.marginTitle')}
                action={
                  <Badge tone="violet" icon={Lock}>
                    {t('common.ownerOnly')}
                  </Badge>
                }
              />
              <dl className="grid grid-cols-3 gap-4">
                <div>
                  <dt className="text-caption text-subtle">{t('invoices.revenue')}</dt>
                  <dd className="font-display text-xl tabular-nums">{f.money(inv.totalCents - inv.taxCents)}</dd>
                </div>
                <div>
                  <dt className="text-caption text-subtle">{t('invoices.cost')}</dt>
                  <dd className="font-display text-xl tabular-nums">{f.money(inv.costCents)}</dd>
                </div>
                <div>
                  <dt className="text-caption text-subtle">{t('invoices.margin')}</dt>
                  <dd className="font-display text-xl text-success tabular-nums">
                    {inv.marginCents != null ? f.money(inv.marginCents) : '—'}
                    {inv.marginCents != null && inv.totalCents - inv.taxCents > 0 ? (
                      <span className="ml-1.5 text-sm">({f.percent(inv.marginCents / (inv.totalCents - inv.taxCents))})</span>
                    ) : null}
                  </dd>
                </div>
              </dl>
            </Card>
          ) : null}
        </div>

        <aside className="grid grid-cols-[minmax(0,1fr)] content-start gap-6">
          <Card padding="lg">
            <CardHeader title={t('invoices.related')} />
            <ul className="grid gap-2 text-sm">
              <li>
                <LinkButton to={`/customers/${inv.customer.id}`} variant="ghost" size="sm" className="-ml-3">
                  {inv.customer.displayName}
                </LinkButton>
              </li>
              {inv.jobId ? (
                <li>
                  <LinkButton to={`/jobs/${inv.jobId}`} variant="ghost" size="sm" iconLeft={<Wrench aria-hidden />} className="-ml-3">
                    J-{inv.jobNumber}
                  </LinkButton>
                </li>
              ) : null}
              {inv.estimateId ? (
                <li>
                  <LinkButton to={`/estimates/${inv.estimateId}`} variant="ghost" size="sm" iconLeft={<FileText aria-hidden />} className="-ml-3">
                    E-{inv.estimateNumber}
                  </LinkButton>
                </li>
              ) : null}
            </ul>
            {inv.lastSentAt ? <p className="mt-3 text-caption text-subtle">{t('invoices.lastSent', { time: f.dateTime(inv.lastSentAt) })}</p> : null}
          </Card>

          <Card padding="none">
            <div className="p-5 pb-3">
              <CardHeader className="mb-0" title={t('invoices.payments')} />
            </div>
            {payments.isLoading ? (
              <div className="px-5 pb-5">
                <Skeleton className="h-14 w-full" />
              </div>
            ) : payments.data?.items.length ? (
              <ul className="divide-y divide-border">
                {payments.data.items.map((pay) => (
                  <li key={pay.id} className="flex items-start gap-3 px-5 py-3.5">
                    <span className="grid size-10 shrink-0 place-items-center rounded-[12px] bg-success/12 text-success">
                      {pay.method === 'card' ? <CreditCard aria-hidden className="size-5" /> : <CircleDollarSign aria-hidden className="size-5" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">{t(`payment.method.${pay.method}`)}</span>
                        <MoneyText cents={pay.amountCents} strong />
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <StatusPill kind="payment" status={pay.status} size="sm" />
                        <span className="text-caption text-subtle">{f.dateTime(pay.receivedAt ?? pay.createdAt)}</span>
                      </div>
                      {pay.reference ? <div className="text-caption text-subtle">#{pay.reference}</div> : null}
                      {pay.refundedCents ? <div className="text-caption text-violet">{t('invoices.refunded', { amount: f.money(pay.refundedCents) })}</div> : null}
                      {pay.failureMessage ? <div className="text-caption text-danger">{pay.failureMessage}</div> : null}
                      {hasPermission(who, 'payments.refund') && pay.status === 'succeeded' && pay.refundedCents < pay.amountCents ? (
                        <Button size="sm" variant="ghost" className="-ml-3 mt-1" iconLeft={<RotateCcw aria-hidden />} onClick={() => setRefunding(pay)}>
                          {t('invoices.refund')}
                        </Button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-5 pb-5 text-sm text-muted">{t('invoices.noPayments')}</p>
            )}
          </Card>

          {hasPermission(who, 'invoices.void') && inv.status !== 'void' && inv.status !== 'paid' ? (
            <Button variant="ghost" className="justify-self-start text-danger" iconLeft={<Ban aria-hidden />} onClick={() => setDialog('void')}>
              {t('invoices.void')}
            </Button>
          ) : null}
        </aside>
      </div>

      {dialog === 'reprice' ? <RepriceDialog invoice={inv} onClose={() => setDialog(null)} /> : null}
      {dialog === 'void' ? <VoidDialog invoice={inv} onClose={() => setDialog(null)} /> : null}
      {dialog === 'offline' ? <OfflineDialog invoice={inv} onClose={() => setDialog(null)} /> : null}
      {refunding ? <RefundDialog payment={refunding} onClose={() => setRefunding(null)} /> : null}
      <CollectPaymentDialog invoiceId={inv.id} open={dialog === 'collect'} onClose={() => setDialog(null)} onPaid={() => void payments.refetch()} />
    </>
  );
}

function Row({ label, cents }: { label: string; cents: number }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted">{label}</dt>
      <dd>
        <MoneyText cents={cents} />
      </dd>
    </div>
  );
}

function DialogError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-md border border-danger/25 bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
      {message}
    </p>
  );
}

function RepriceDialog({ invoice, onClose }: { invoice: InvoiceDto; onClose: () => void }) {
  const t = useAppT();
  const toast = useToast();
  const { reprice } = useInvoiceActions(invoice.id);
  const codes = invoice.appliedRules.map((r) => r.code);
  const [waiveDiagnosticFee, setWaiveDiag] = useState(codes.includes('diagnostic_fee_waived_override'));
  const [waiveAfterHoursFee, setWaiveAfter] = useState(codes.includes('after_hours_fee_waived_override'));
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('invoices.repriceTitle')}
      description={t('invoices.repriceBody')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            loading={reprice.isPending}
            disabled={reason.trim().length < 3}
            onClick={async () => {
              try {
                await reprice.mutateAsync({ overrides: { waiveDiagnosticFee, waiveAfterHoursFee }, reason: reason.trim() });
                toast.success(t('invoices.repriced'));
                onClose();
              } catch (err) {
                setError(errorMessage(err, t('common.errorRetry')));
              }
            }}
          >
            {t('invoices.repriceSave')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Switch label={t('invoices.waiveDiagnostic')} checked={waiveDiagnosticFee} onCheckedChange={setWaiveDiag} />
        <Switch label={t('invoices.waiveAfterHours')} checked={waiveAfterHoursFee} onCheckedChange={setWaiveAfter} />
        <Textarea label={t('common.reason')} hint={t('invoices.reasonHint')} value={reason} onChange={(e) => setReason(e.target.value)} rows={3} required />
        <DialogError message={error} />
      </div>
    </Dialog>
  );
}

function VoidDialog({ invoice, onClose }: { invoice: InvoiceDto; onClose: () => void }) {
  const t = useAppT();
  const toast = useToast();
  const actions = useInvoiceActions(invoice.id);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      open
      onClose={onClose}
      role="alertdialog"
      title={t('invoices.voidTitle', { number: invoice.numberLabel })}
      description={t('invoices.voidBody')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.back')}
          </Button>
          <Button
            variant="danger"
            loading={actions.void.isPending}
            disabled={reason.trim().length < 3}
            onClick={async () => {
              try {
                await actions.void.mutateAsync(reason.trim());
                toast.success(t('invoices.voided'));
                onClose();
              } catch (err) {
                setError(errorMessage(err, t('common.errorRetry')));
              }
            }}
          >
            {t('invoices.void')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Textarea label={t('common.reason')} value={reason} onChange={(e) => setReason(e.target.value)} rows={3} required />
        <DialogError message={error} />
      </div>
    </Dialog>
  );
}

function OfflineDialog({ invoice, onClose }: { invoice: InvoiceDto; onClose: () => void }) {
  const t = useAppT();
  const toast = useToast();
  const actions = useInvoiceActions(invoice.id);
  const [method, setMethod] = useState<OfflinePaymentMethod>('cash');
  const [amount, setAmount] = useState(centsToInput(invoice.balanceCents));
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);
  const cents = parseCentsInput(amount);
  const invalid = cents == null || cents < 1 || cents > invoice.balanceCents;
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('invoices.recordTitle')}
      description={t('invoices.recordBody', { balance: centsToInput(invoice.balanceCents) })}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            loading={actions.recordOffline.isPending}
            disabled={invalid}
            onClick={async () => {
              if (cents == null) return;
              try {
                await actions.recordOffline.mutateAsync({ method, amountCents: cents, ...(reference.trim() ? { reference: reference.trim() } : {}) });
                toast.success(t('invoices.recorded'));
                onClose();
              } catch (err) {
                setError(errorMessage(err, t('common.errorRetry')));
              }
            }}
          >
            {t('invoices.recordSave')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Select
          label={t('invoices.method')}
          value={method}
          onChange={(e) => setMethod(e.target.value as OfflinePaymentMethod)}
          options={OFFLINE_PAYMENT_METHODS.map((m) => ({ value: m, label: t(`payment.method.${m}`) }))}
        />
        <Input
          label={t('common.amount')}
          inputMode="decimal"
          leading="$"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          error={amount && invalid ? t('invoices.amountInvalid') : undefined}
        />
        <Input
          label={method === 'check' ? t('invoices.checkNumber') : t('invoices.reference')}
          value={reference}
          onChange={(e) => setReference(e.target.value)}
          optional
        />
        <DialogError message={error} />
      </div>
    </Dialog>
  );
}

function RefundDialog({ payment, onClose }: { payment: TeamPaymentDto; onClose: () => void }) {
  const t = useAppT();
  const toast = useToast();
  const refund = useRefund();
  const remaining = payment.amountCents - payment.refundedCents;
  const [amount, setAmount] = useState(centsToInput(remaining));
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const cents = parseCentsInput(amount);
  const invalid = cents == null || cents < 1 || cents > remaining;
  return (
    <Dialog
      open
      onClose={onClose}
      role="alertdialog"
      title={t('invoices.refundTitle')}
      description={payment.method === 'card' ? t('invoices.refundCardBody') : t('invoices.refundCashBody')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="danger"
            loading={refund.isPending}
            disabled={invalid}
            onClick={async () => {
              if (cents == null) return;
              try {
                const result = await refund.mutateAsync({ paymentId: payment.id, input: { amountCents: cents, ...(reason.trim() ? { reason: reason.trim() } : {}) } });
                toast.success(result.refund.status === 'pending' ? t('invoices.refundPending') : t('invoices.refundDone'));
                onClose();
              } catch (err) {
                setError(errorMessage(err, t('common.errorRetry')));
              }
            }}
          >
            {t('invoices.refund')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Input label={t('common.amount')} inputMode="decimal" leading="$" value={amount} onChange={(e) => setAmount(e.target.value)} error={amount && invalid ? t('invoices.amountInvalid') : undefined} />
        <Textarea label={t('common.reason')} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} optional />
        <DialogError message={error} />
      </div>
    </Dialog>
  );
}
