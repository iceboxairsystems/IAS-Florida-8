import { Link, useParams } from 'react-router';
import { CalendarClock, CircleCheckBig, CreditCard, Hourglass, MessageSquareText, Repeat, Wallet } from 'lucide-react';
import type { InvoiceDto } from '@ias/shared';
import { Card, MoneyText, Skeleton, StatusPill, addressToString, buttonClasses, cn, useFormatters, useI18n } from '@ias/ui';
import { useInvoice, usePaymentMethods, usePayments } from '../../api/billing';
import { AnimatedMoney } from '../../components/motion/AnimatedMoney';
import { FadeUp } from '../../components/motion/Reveal';
import { Page, Section } from '../../components/Page';
import { LineList, TotalsList, WaivedRules } from '../../components/PriceBreakdown';
import { PdfButton } from '../../components/PdfButton';
import { LoadError } from '../../components/QueryState';
import { billState, isPayable, paymentMethodLabel } from '../../lib/billing';
import { useAppT } from '../../i18n';

export function InvoiceDetailScreen() {
  const { id } = useParams();
  const t = useAppT();
  const query = useInvoice(id);
  const back = { backTo: '/billing?tab=bills', backLabel: t('billing.title') };
  if (query.isPending) {
    return (
      <Page {...back} title={<Skeleton className="h-9 w-48" />}>
        <Skeleton className="h-96 w-full rounded-xl" />
      </Page>
    );
  }
  if (query.isError) {
    return (
      <Page {...back} title={t('billing.tab.bills')}>
        <LoadError error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      </Page>
    );
  }
  return <InvoiceView invoice={query.data} />;
}

function InvoiceView({ invoice }: { invoice: InvoiceDto }) {
  const t = useAppT();
  const f = useFormatters();
  const { language } = useI18n();
  const payments = usePayments();
  const methods = usePaymentMethods();
  const state = billState(invoice);
  const payable = isPayable(invoice);
  const mine = payments.items.filter((p) => p.invoiceId === invoice.id);
  const processing = mine.some((p) => p.status === 'processing');
  const autopay = methods.data?.find((m) => m.autopayEnabled);
  const lines = [...invoice.lines].sort((a, b) => a.sortOrder - b.sortOrder);

  const headline =
    state === 'paid'
      ? invoice.paidAt
        ? t('bill.paidOn', { date: f.date(invoice.paidAt, 'medium') })
        : t('status.invoice.paid')
      : state === 'overdue' && invoice.dueAt
        ? t('bill.overdue', { date: f.date(invoice.dueAt, 'medium') })
        : invoice.dueAt
          ? t('bill.dueOn', { date: f.date(invoice.dueAt, 'medium') })
          : invoice.issuedAt
            ? t('bill.issuedOn', { date: f.date(invoice.issuedAt, 'medium') })
            : '';

  return (
    <Page
      backTo="/billing?tab=bills"
      backLabel={t('billing.title')}
      eyebrow={invoice.numberLabel}
      title={t('bill.number', { number: invoice.numberLabel })}
      meta={<StatusPill kind="invoice" status={invoice.status} />}
      subtitle={invoice.property ? addressToString(invoice.property) : undefined}
      actions={<PdfButton kind="invoice" id={invoice.id} />}
      width="medium"
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,320px)] lg:items-start">
        <div className="flex min-w-0 flex-col gap-6">
          {/* Balance */}
          <FadeUp className={payable ? 'aura-sunset' : state === 'paid' ? 'aura-mint' : undefined}>
          <Card variant={payable ? 'featured' : 'glass'} padding="lg" className="surface-lift overflow-hidden">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className={cn('eyebrow', payable ? 'text-accent' : 'text-success')}>
                  {payable ? t('bill.balance') : state === 'void' ? t('status.invoice.void') : t('status.invoice.paid')}
                </div>
                <AnimatedMoney cents={payable ? invoice.balanceCents : invoice.totalCents} size="display" className="mt-2" />
                <p className={cn('mt-2 flex items-center gap-1.5 text-sm', state === 'overdue' ? 'font-semibold text-danger' : 'text-muted')}>
                  {state === 'paid' ? <CircleCheckBig aria-hidden className="size-4 text-success" /> : <CalendarClock aria-hidden className="size-4" />}
                  {headline}
                </p>
              </div>
              {payable && !processing ? (
                <Link to={`/invoices/${invoice.id}/pay`} className={buttonClasses({ size: 'lg', className: 'w-full sm:w-auto' })}>
                  <CreditCard aria-hidden />
                  {t('bill.pay', { amount: f.money(invoice.balanceCents) })}
                </Link>
              ) : null}
            </div>
            {processing ? (
              <p className="mt-4 flex items-start gap-2 rounded-lg bg-primary/10 px-3 py-2.5 text-sm text-fg">
                <Hourglass aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
                {t('bill.processing')}
              </p>
            ) : payable && autopay ? (
              <p className="mt-4 flex items-start gap-2 rounded-lg bg-primary/10 px-3 py-2.5 text-sm text-fg">
                <Repeat aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
                {t('bill.autopayOn', { method: paymentMethodLabel(autopay, language) })}
              </p>
            ) : null}
            {state === 'void' ? <p className="mt-3 text-sm text-muted">{t('bill.void')}</p> : null}
          </Card>
          </FadeUp>

          {invoice.customerNote ? (
            <Card variant="outline">
              <h2 className="flex items-center gap-1.5 text-caption font-semibold tracking-wide text-subtle uppercase">
                <MessageSquareText aria-hidden className="size-4" />
                {t('bill.note')}
              </h2>
              <p className="mt-1.5 text-[0.9375rem] leading-relaxed whitespace-pre-line text-fg">{invoice.customerNote}</p>
            </Card>
          ) : null}

          <Section title={t('bill.lines')} id="lines">
            <Card>
              <LineList lines={lines} rules={invoice.appliedRules} />
              <WaivedRules rules={invoice.appliedRules} className="mt-3" />
              <TotalsList totals={invoice} className="mt-4 rounded-lg bg-fg/[0.035] p-3.5">
                {invoice.amountPaidCents > 0 ? (
                  <>
                    <div className="flex items-baseline justify-between gap-4">
                      <dt className="text-muted">{t('bill.paid')}</dt>
                      <dd>
                        <MoneyText cents={-invoice.amountPaidCents} tone="success" />
                      </dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-4 border-t border-border pt-2">
                      <dt className="font-semibold text-fg">{t('bill.balance')}</dt>
                      <dd>
                        <MoneyText cents={invoice.balanceCents} size="lg" strong />
                      </dd>
                    </div>
                  </>
                ) : null}
              </TotalsList>
            </Card>
          </Section>
        </div>

        <aside className="flex flex-col gap-4">
          <Card>
            <h2 className="text-sm font-bold text-fg">{t('bill.payments')}</h2>
            {payments.isPending ? (
              <Skeleton className="mt-3 h-12 w-full" />
            ) : mine.length === 0 ? (
              <p className="mt-2 text-sm text-muted">{t('bill.noPayments')}</p>
            ) : (
              <ul className="mt-2 flex flex-col divide-y divide-border">
                {mine.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 text-sm font-semibold text-fg">
                        <Wallet aria-hidden className="size-4 text-subtle" />
                        {paymentMethodLabel({ type: p.method, brand: p.methodBrand, last4: p.methodLast4 }, language)}
                      </p>
                      <p className="text-caption text-subtle">{f.date(p.receivedAt ?? p.createdAt, 'medium')}</p>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <MoneyText cents={p.amountCents} strong />
                      <StatusPill kind="payment" status={p.status} size="sm" />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <dl className="flex flex-col gap-2 rounded-xl border border-border p-4 text-sm">
            {invoice.issuedAt ? (
              <div className="flex min-h-7 items-center justify-between gap-3">
                <dt className="text-muted">{t('bill.issued')}</dt>
                <dd className="font-medium text-fg">{f.date(invoice.issuedAt, 'medium')}</dd>
              </div>
            ) : null}
            {invoice.jobId && invoice.jobNumber ? (
              <div className="flex min-h-7 items-center justify-between gap-3">
                <dt className="text-muted">{t('bill.visit')}</dt>
                <dd>
                  <Link to={`/visits/${invoice.jobId}`} className="-my-2 inline-flex min-h-11 items-center font-semibold text-primary hover:underline">
                    J-{invoice.jobNumber}
                  </Link>
                </dd>
              </div>
            ) : null}
            {invoice.estimateId && invoice.estimateNumber ? (
              <div className="flex min-h-7 items-center justify-between gap-3">
                <dt className="text-muted">{t('bill.estimate')}</dt>
                <dd>
                  <Link to={`/estimates/${invoice.estimateId}`} className="-my-2 inline-flex min-h-11 items-center font-semibold text-primary hover:underline">
                    E-{invoice.estimateNumber}
                  </Link>
                </dd>
              </div>
            ) : null}
          </dl>
        </aside>
      </div>
    </Page>
  );
}
