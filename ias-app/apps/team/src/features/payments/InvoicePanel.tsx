import { useState } from 'react';
import { CircleCheckBig, CreditCard, FileDown, Info } from 'lucide-react';
import { APPLIED_RULE_LABELS, AUTOMATIC_LINE_LABELS, type InvoiceDto } from '@ias/shared';
import { Button, Card, MoneyText, StatusPill, cn, useFormatters, useI18n, useToast } from '@ias/ui';
import { usePdfOpener } from '../../lib/signedUrls';
import { CollectPaymentDialog } from './CollectPaymentDialog';
import { usePaymentsT } from './i18n';

const ROW_RULES = ['diagnostic_fee_charged', 'after_hours_fee_charged', 'member_discount_applied'];

/** An invoice as the technician shows it to the customer: lines, automatic fees and discounts, totals, balance. */
export function InvoicePanel({ invoice, onPaid }: { invoice: InvoiceDto; onPaid?: () => void }) {
  const t = usePaymentsT();
  const f = useFormatters();
  const { language } = useI18n();
  const [collecting, setCollecting] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const toast = useToast();
  const pdf = usePdfOpener({ kind: 'invoice_pdf', id: invoice.id, lang: invoice.customer.language });
  const openPdf = async () => {
    setPdfBusy(true);
    try {
      await pdf.open();
    } catch {
      toast.error(t('payments.error.generic'));
    } finally {
      setPdfBusy(false);
    }
  };
  const payable =
    invoice.balanceCents > 0 && (invoice.status === 'open' || invoice.status === 'partially_paid');
  const notes = invoice.appliedRules.filter((r) => !ROW_RULES.includes(r.code));

  return (
    <Card padding="none" className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-4 sm:px-5">
        <div className="min-w-0">
          <div className="eyebrow text-subtle">{invoice.numberLabel}</div>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <h3 className="font-display text-heading leading-tight">
              {invoice.customer.displayName}
            </h3>
            <StatusPill kind="invoice" status={invoice.status} />
          </div>
          {invoice.issuedAt ? (
            <p className="mt-0.5 text-sm text-muted">
              {t('payments.invoice.issued', { date: f.date(invoice.issuedAt, 'medium') })}
            </p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => void openPdf()}
          disabled={pdfBusy}
          aria-busy={pdfBusy}
          className="inline-flex h-11 items-center gap-1.5 rounded-pill px-3 text-sm font-semibold text-primary hover:bg-primary/10 disabled:opacity-60"
        >
          <FileDown aria-hidden className="size-4.5" />
          PDF
        </button>
      </div>

      <ul className="divide-y divide-border px-4 sm:px-5">
        {invoice.lines.map((line) => (
          <li key={line.id} className="flex items-baseline justify-between gap-4 py-3">
            <div className="min-w-0">
              <div className={cn('text-[0.9375rem] text-fg', line.automatic && 'text-muted')}>
                {line.automatic
                  ? (AUTOMATIC_LINE_LABELS[line.kind]?.[language] ?? line.description)
                  : line.description}
              </div>
              {!line.automatic && line.quantity !== 1 ? (
                <div className="text-caption text-subtle tabular-nums">
                  {f.number(line.quantity)} × {f.money(line.unitPriceCents)}
                </div>
              ) : null}
            </div>
            <MoneyText cents={line.amountCents} />
          </li>
        ))}
      </ul>

      <dl className="mx-4 mb-4 flex flex-col gap-2 rounded-lg bg-surface-2 px-4 py-3.5 text-sm sm:mx-5">
        <div className="flex justify-between gap-4">
          <dt className="text-muted">{t('payments.invoice.subtotal')}</dt>
          <dd>
            <MoneyText cents={invoice.totalCents - invoice.taxCents} tone="muted" />
          </dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-muted">{t('payments.invoice.tax')}</dt>
          <dd>
            <MoneyText cents={invoice.taxCents} tone="muted" />
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-4 border-t border-border pt-2">
          <dt className="font-bold text-fg">{t('payments.invoice.total')}</dt>
          <dd>
            <MoneyText cents={invoice.totalCents} size="lg" strong />
          </dd>
        </div>
        {invoice.amountPaidCents > 0 ? (
          <div className="flex justify-between gap-4">
            <dt className="text-muted">{t('payments.invoice.paid')}</dt>
            <dd>
              <MoneyText cents={-invoice.amountPaidCents} tone="success" />
            </dd>
          </div>
        ) : null}
      </dl>

      {notes.length ? (
        <ul className="mx-4 mb-4 flex flex-col gap-1.5 sm:mx-5">
          {notes.map((rule) => (
            <li key={rule.code} className="flex items-start gap-2 text-caption text-success">
              <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              <span>
                {APPLIED_RULE_LABELS[rule.code][language]}
                {rule.amountCents ? ` (${f.money(rule.amountCents)})` : ''}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      <div
        className={cn(
          'flex flex-col gap-3 border-t px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5',
          payable ? 'border-accent/30 bg-accent/8' : 'border-success/25 bg-success/8',
        )}
      >
        <div>
          <div className="eyebrow text-subtle">
            {payable ? t('payments.invoice.balance') : t('payments.invoice.paidInFull')}
          </div>
          {payable ? (
            <MoneyText cents={invoice.balanceCents} size="display" />
          ) : (
            <div className="mt-1 flex items-center gap-2 text-lg font-bold text-success">
              <CircleCheckBig aria-hidden className="size-5" />
              {invoice.paidAt
                ? t('payments.invoice.paidOn', { date: f.date(invoice.paidAt, 'medium') })
                : t('status.invoice.paid')}
            </div>
          )}
        </div>
        {payable ? (
          <Button
            size="lg"
            onClick={() => setCollecting(true)}
            iconLeft={<CreditCard aria-hidden />}
            className="h-14 sm:min-w-56"
          >
            {t('payments.collect.cta')}
          </Button>
        ) : null}
      </div>

      <CollectPaymentDialog
        invoiceId={invoice.id}
        open={collecting}
        onClose={() => setCollecting(false)}
        onPaid={onPaid}
      />
    </Card>
  );
}
