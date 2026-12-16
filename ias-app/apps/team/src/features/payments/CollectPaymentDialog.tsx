import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react';
import { motion } from 'motion/react';
import { Banknote, CircleCheckBig, CreditCard, Mail, ReceiptText, ScrollText } from 'lucide-react';
import type { OfflinePaymentMethod } from '@ias/shared';
import {
  Button,
  Dialog,
  ErrorState,
  Input,
  MoneyText,
  SegmentedControl,
  Skeleton,
  useFormatters,
} from '@ias/ui';
import { isPreviewBuild } from '../../components/PreviewBadge';
import { errorMessage } from '../../lib/errors';
import type { CollectPaymentDialogProps } from './index';
import { useInvoice, useRecordOfflinePayment, useRefreshAfterPayment } from './api';
import type { CardOutcome } from './CardPayment';
import { usePaymentsT, type PaymentsKey } from './i18n';
import { centsToInput, checkOfflineAmount } from '../../lib/money';

const CardPayment = lazy(() => import('./CardPayment'));

type Method = 'card' | 'cash' | 'check';

interface Success {
  method: Method;
  amountCents: number;
  processing: boolean;
}

const PROBLEM_KEY: Record<'invalid' | 'zero' | 'over_balance', PaymentsKey> = {
  invalid: 'payments.offline.invalid',
  zero: 'payments.offline.zero',
  over_balance: 'payments.offline.overBalance',
};

/** Collect what the customer owes: card on the phone (Stripe) or cash / check recorded by hand. */
export function CollectPaymentDialog({
  invoiceId,
  open,
  onClose,
  onPaid,
}: CollectPaymentDialogProps) {
  const t = usePaymentsT();
  const f = useFormatters();
  const invoice = useInvoice(invoiceId, open);
  const refresh = useRefreshAfterPayment();
  // The hosted test version has no card processing (no Stripe keys): it starts on cash. Card stays
  // selectable and explains that cards are off, as everywhere else Stripe is not set up.
  const [method, setMethod] = useState<Method>(isPreviewBuild() ? 'cash' : 'card');
  const [success, setSuccess] = useState<Success | null>(null);

  useEffect(() => {
    if (open) {
      setSuccess(null);
      setMethod(isPreviewBuild() ? 'cash' : 'card');
    }
  }, [open]);

  const done = (result: Success) => {
    setSuccess(result);
    refresh(invoiceId);
    onPaid?.();
  };

  const data = invoice.data;
  const balance = data?.balanceCents ?? 0;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="md"
      icon={<ReceiptText aria-hidden />}
      title={success ? t('payments.success.title') : t('payments.collect.title')}
      description={data ? `${data.numberLabel} · ${data.customer.displayName}` : undefined}
    >
      {success ? (
        <SuccessView
          success={success}
          customer={data?.customer.displayName ?? ''}
          onClose={onClose}
        />
      ) : invoice.isPending ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-20 rounded-xl" />
          <Skeleton className="h-12 rounded-pill" />
          <Skeleton className="h-40 rounded-xl" />
        </div>
      ) : invoice.isError || !data ? (
        <ErrorState
          size="sm"
          onRetry={() => void invoice.refetch()}
          retrying={invoice.isFetching}
        />
      ) : balance <= 0 ? (
        <div className="flex flex-col items-center gap-3 py-4 text-center">
          <CircleCheckBig aria-hidden className="size-10 text-success" />
          <p className="font-bold text-fg">{t('payments.collect.nothingDue')}</p>
          <Button variant="secondary" onClick={onClose}>
            {t('payments.common.close')}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <div className="flex items-end justify-between gap-3 rounded-xl bg-surface-2 px-4 py-3.5">
            <div>
              <div className="eyebrow text-subtle">{t('payments.collect.balance')}</div>
              {data.amountPaidCents > 0 ? (
                <div className="mt-0.5 text-caption text-muted tabular-nums">
                  {t('payments.collect.paidSoFar', {
                    paid: f.money(data.amountPaidCents),
                    total: f.money(data.totalCents),
                  })}
                </div>
              ) : null}
            </div>
            <MoneyText cents={balance} size="display" />
          </div>

          <SegmentedControl
            aria-label={t('payments.collect.method')}
            fullWidth
            value={method}
            onChange={setMethod}
            options={[
              { value: 'card', label: t('payments.method.card'), icon: CreditCard },
              { value: 'cash', label: t('payments.method.cash'), icon: Banknote },
              { value: 'check', label: t('payments.method.check'), icon: ScrollText },
            ]}
          />

          {method === 'card' ? (
            <Suspense fallback={<Skeleton className="h-48 rounded-xl" />}>
              <CardPayment
                invoiceId={invoiceId}
                onUnavailable={() => setMethod('cash')}
                onSuccess={(outcome: CardOutcome) =>
                  done({
                    method: 'card',
                    amountCents: outcome.amountCents,
                    processing: outcome.status === 'processing',
                  })
                }
              />
            </Suspense>
          ) : (
            <OfflineForm
              key={method}
              invoiceId={invoiceId}
              method={method}
              balanceCents={balance}
              onDone={(amountCents) => done({ method, amountCents, processing: false })}
            />
          )}
        </div>
      )}
    </Dialog>
  );
}

function OfflineForm({
  invoiceId,
  method,
  balanceCents,
  onDone,
}: {
  invoiceId: string;
  method: Extract<OfflinePaymentMethod, 'cash' | 'check'>;
  balanceCents: number;
  onDone: (amountCents: number) => void;
}) {
  const t = usePaymentsT();
  const f = useFormatters();
  const record = useRecordOfflinePayment(invoiceId);
  const [amount, setAmount] = useState(() => centsToInput(balanceCents));
  const [reference, setReference] = useState('');
  const [touched, setTouched] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const check = checkOfflineAmount(amount, balanceCents);
  const amountError =
    touched && check.problem
      ? t(PROBLEM_KEY[check.problem], { balance: f.money(balanceCents) })
      : undefined;
  const referenceError =
    touched && method === 'check' && !reference.trim()
      ? t('payments.offline.checkNumberRequired')
      : undefined;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (check.problem || check.cents === null) return;
    if (method === 'check' && !reference.trim()) return;
    setServerError(null);
    record.mutate(
      {
        method,
        amountCents: check.cents,
        ...(reference.trim() ? { reference: reference.trim() } : {}),
      },
      {
        onSuccess: (payment) => onDone(payment.amountCents),
        onError: (e) => setServerError(errorMessage(e, t('payments.error.generic'))),
      },
    );
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <Input
        label={
          method === 'cash' ? t('payments.offline.cashAmount') : t('payments.offline.checkAmount')
        }
        inputMode="decimal"
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
        onBlur={() => setTouched(true)}
        leading={<span className="text-base font-semibold text-subtle">$</span>}
        error={amountError}
        hint={
          check.cents !== null && check.cents < balanceCents && !check.problem
            ? t('payments.offline.partial', { left: f.money(balanceCents - check.cents) })
            : undefined
        }
        className="text-lg font-semibold tabular-nums"
      />
      {check.cents !== balanceCents ? (
        <button
          type="button"
          onClick={() => setAmount(centsToInput(balanceCents))}
          className="-mt-2 self-start text-sm font-semibold text-primary underline-offset-4 hover:underline"
        >
          {t('payments.offline.fullBalance', { amount: f.money(balanceCents) })}
        </button>
      ) : null}
      <Input
        label={method === 'check' ? t('payments.offline.checkNumber') : t('payments.offline.note')}
        optional={method !== 'check'}
        value={reference}
        onChange={(e) => setReference(e.target.value)}
        inputMode={method === 'check' ? 'numeric' : 'text'}
        maxLength={120}
        error={referenceError}
      />
      {serverError ? (
        <p
          role="alert"
          className="rounded-lg border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-sm font-semibold text-danger"
        >
          {serverError}
        </p>
      ) : null}
      <Button
        type="submit"
        size="lg"
        fullWidth
        loading={record.isPending}
        iconLeft={method === 'cash' ? <Banknote aria-hidden /> : <ScrollText aria-hidden />}
        className="h-14"
      >
        {t(method === 'cash' ? 'payments.offline.recordCash' : 'payments.offline.recordCheck', {
          amount: check.cents !== null && !check.problem ? f.money(check.cents) : '',
        })}
      </Button>
    </form>
  );
}

function SuccessView({
  success,
  customer,
  onClose,
}: {
  success: Success;
  customer: string;
  onClose: () => void;
}) {
  const t = usePaymentsT();
  return (
    <div className="flex flex-col items-center gap-4 py-2 text-center" role="status">
      <motion.span
        initial={{ scale: 0.4, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 380, damping: 18 }}
        className="grid size-20 place-items-center rounded-full bg-success/15 text-success shadow-[0_0_0_8px_rgb(52_211_153/0.08)]"
      >
        <CircleCheckBig aria-hidden className="size-10" strokeWidth={2.2} />
      </motion.span>
      <div>
        <MoneyText cents={success.amountCents} size="display" />
        <p className="mt-2 text-[0.9375rem] font-semibold text-fg">
          {success.processing
            ? t('payments.success.processing')
            : t(`payments.success.${success.method}`)}
        </p>
      </div>
      <p className="flex items-center gap-2 rounded-pill bg-surface-2 px-4 py-2 text-sm text-muted">
        <Mail aria-hidden className="size-4 shrink-0 text-primary" />
        {success.processing
          ? t('payments.success.receiptLater', { customer })
          : t('payments.success.receipt', { customer })}
      </p>
      <Button size="lg" fullWidth onClick={onClose} className="mt-1">
        {t('payments.common.done')}
      </Button>
    </div>
  );
}
