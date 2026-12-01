/**
 * Pay a bill with Stripe: a saved card/bank in one tap, or a new one in the
 * Payment Element (card + US bank account). Loaded lazily with Stripe.js.
 */
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import type { Stripe } from '@stripe/stripe-js';
import { CircleCheckBig, CreditCard, Landmark, Lock, Plus } from 'lucide-react';
import type { InvoiceDto, PaymentIntentResponse, SavedPaymentMethodDto } from '@ias/shared';
import { Button, Card, MoneyText, Skeleton, buttonClasses, cn, useFormatters, useI18n, useTheme } from '@ias/ui';
import { useInvoice, usePaymentIntent, usePaymentMethods, useRefreshBilling } from '../../api/billing';
import { Page } from '../../components/Page';
import { PaymentsUnavailable } from '../../components/PaymentsUnavailable';
import { LoadError, useErrorMessage } from '../../components/QueryState';
import { ApiError } from '../../lib/api';
import { expiryState, isPayable, paymentMethodLabel } from '../../lib/billing';
import { getStripe, returnUrl, stripeAppearance, stripeLocale } from '../../lib/stripe';
import { useAppT } from '../../i18n';

export function PayInvoiceScreen() {
  const { id = '' } = useParams();
  const t = useAppT();
  const invoice = useInvoice(id);
  const back = { backTo: `/invoices/${id}`, backLabel: t('result.viewBill') };

  if (invoice.isPending) {
    return (
      <Page {...back} title={t('pay.title')} width="narrow">
        <Skeleton className="h-80 w-full rounded-xl" />
      </Page>
    );
  }
  if (invoice.isError) {
    return (
      <Page {...back} title={t('pay.title')} width="narrow">
        <LoadError error={invoice.error} onRetry={() => void invoice.refetch()} />
      </Page>
    );
  }
  return (
    <Page {...back} title={t('pay.title')} eyebrow={invoice.data.numberLabel} width="narrow">
      {isPayable(invoice.data) ? <PayForm invoice={invoice.data} /> : <AlreadyPaid invoice={invoice.data} />}
    </Page>
  );
}

function AlreadyPaid({ invoice }: { invoice: InvoiceDto }) {
  const t = useAppT();
  return (
    <Card padding="lg" className="flex flex-col items-start gap-3">
      <CircleCheckBig aria-hidden className="size-8 text-success" />
      <p className="text-[1.0625rem] font-semibold text-fg">{t('pay.alreadyPaid')}</p>
      <Link to={`/invoices/${invoice.id}`} className={buttonClasses({ variant: 'outline' })}>
        {t('result.viewBill')}
      </Link>
    </Card>
  );
}

type Choice = { kind: 'saved'; method: SavedPaymentMethodDto } | { kind: 'new' };

function usable(method: SavedPaymentMethodDto): boolean {
  return (method.type === 'card' || method.type === 'us_bank_account') && expiryState(method) !== 'expired';
}

function PayForm({ invoice }: { invoice: InvoiceDto }) {
  const t = useAppT();
  const f = useFormatters();
  const { language } = useI18n();
  const methods = usePaymentMethods();
  const saved = useMemo(() => (methods.data ?? []).filter(usable), [methods.data]);
  const [choiceId, setChoiceId] = useState<string | null>(null);

  // Default: the autopay/default saved method, else a new one.
  useEffect(() => {
    if (choiceId !== null || methods.isPending) return;
    const preferred = saved.find((m) => m.autopayEnabled) ?? saved.find((m) => m.isDefault) ?? saved[0];
    setChoiceId(preferred ? preferred.id : 'new');
  }, [choiceId, methods.isPending, saved]);

  const choice: Choice | null =
    choiceId === null ? null : choiceId === 'new' ? { kind: 'new' } : (() => {
      const method = saved.find((m) => m.id === choiceId);
      return method ? { kind: 'saved' as const, method } : { kind: 'new' as const };
    })();

  return (
    <div className="flex flex-col gap-6">
      <Card variant="featured" padding="lg">
        <div className="eyebrow text-accent">{t('pay.amount')}</div>
        <MoneyText cents={invoice.balanceCents} size="display" className="mt-2 block" />
        <p className="mt-2 text-sm text-muted">
          {t('pay.for', { number: invoice.numberLabel, date: f.date(invoice.issuedAt ?? invoice.createdAt, 'medium') })}
        </p>
      </Card>

      {methods.isPending ? (
        <Skeleton className="h-32 w-full rounded-xl" />
      ) : saved.length ? (
        <fieldset className="flex flex-col gap-2.5">
          <legend className="mb-2 text-sm font-semibold text-fg">{t('pay.with')}</legend>
          {saved.map((method) => (
            <MethodOption
              key={method.id}
              checked={choiceId === method.id}
              onChange={() => setChoiceId(method.id)}
              icon={method.type === 'us_bank_account' ? <Landmark aria-hidden /> : <CreditCard aria-hidden />}
              title={paymentMethodLabel(method, language)}
              description={method.type === 'us_bank_account' ? t('pay.achNote') : undefined}
            />
          ))}
          <MethodOption
            checked={choiceId === 'new'}
            onChange={() => setChoiceId('new')}
            icon={<Plus aria-hidden />}
            title={t('pay.new')}
            description={t('pay.newBody')}
          />
        </fieldset>
      ) : null}

      {choice ? <PaymentStep key={choice.kind === 'saved' ? choice.method.id : 'new'} invoice={invoice} choice={choice} /> : null}

      <p className="flex items-start gap-2 text-caption text-subtle">
        <Lock aria-hidden className="mt-px size-3.5 shrink-0" />
        {t('pay.secure')}
      </p>
    </div>
  );
}

function MethodOption({ checked, onChange, icon, title, description }: { checked: boolean; onChange: () => void; icon: ReactNode; title: string; description?: string }) {
  return (
    <label
      className={cn(
        'flex min-h-16 cursor-pointer items-center gap-3 rounded-xl border bg-surface-1 px-4 py-3 transition-colors',
        checked ? 'border-primary bg-primary/6 shadow-glow-ice' : 'border-border hover:border-primary/50',
        'has-[:focus-visible]:outline-[length:var(--ias-focus-width)] has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus has-[:focus-visible]:outline-solid',
      )}
    >
      <input type="radio" name="pay-with" checked={checked} onChange={onChange} className="visually-hidden" />
      <span className={cn('grid size-10 shrink-0 place-items-center rounded-md [&_svg]:size-5', checked ? 'bg-primary text-primary-fg' : 'bg-surface-3 text-muted')}>
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-fg">{title}</span>
        {description ? <span className="block text-caption text-muted">{description}</span> : null}
      </span>
      <span aria-hidden className={cn('size-5 shrink-0 rounded-full border-2', checked ? 'border-primary bg-primary shadow-[inset_0_0_0_3px_var(--ias-surface-1)]' : 'border-border-strong')} />
    </label>
  );
}

/** Creates the PaymentIntent, then shows either a one-tap button (saved) or the Payment Element (new). */
function PaymentStep({ invoice, choice }: { invoice: InvoiceDto; choice: Choice }) {
  const t = useAppT();
  const errorMessage = useErrorMessage();
  const intent = usePaymentIntent(invoice.id);
  const [stripe, setStripe] = useState<Stripe | null>(null);
  const [stripeError, setStripeError] = useState(false);
  const { mutate } = intent;
  const savedId = choice.kind === 'saved' ? choice.method.id : undefined;

  useEffect(() => {
    mutate(savedId);
  }, [mutate, savedId]);

  useEffect(() => {
    if (!intent.data) return;
    let cancelled = false;
    getStripe(intent.data.publishableKey)
      .then((s) => {
        if (!cancelled) setStripe(s);
        if (!s && !cancelled) setStripeError(true);
      })
      .catch(() => !cancelled && setStripeError(true));
    return () => {
      cancelled = true;
    };
  }, [intent.data]);

  if (intent.isError) {
    if (intent.error instanceof ApiError && intent.error.status === 503) return <PaymentsUnavailable />;
    return <LoadError error={intent.error} onRetry={() => mutate(savedId)} />;
  }
  if (stripeError) return <LoadError error={new Error(t('pay.stripeLoadError'))} onRetry={() => window.location.reload()} />;
  if (!intent.data || !stripe) {
    return (
      <div className="flex flex-col gap-3" aria-busy="true">
        <p className="text-sm text-muted">{t('pay.preparing')}</p>
        <Skeleton className="h-40 w-full rounded-xl" />
      </div>
    );
  }
  if (choice.kind === 'saved') return <SavedMethodPay invoice={invoice} intent={intent.data} stripe={stripe} />;
  return <NewMethodPay invoice={invoice} intent={intent.data} stripe={stripe} errorMessage={errorMessage} />;
}

function useFinish(invoice: InvoiceDto) {
  const navigate = useNavigate();
  const refresh = useRefreshBilling();
  return (status: 'succeeded' | 'processing', amountCents: number) => {
    refresh(invoice.id);
    navigate(`/invoices/${invoice.id}/paid?redirect_status=${status}&amount=${amountCents}`, { replace: true });
  };
}

function SavedMethodPay({ invoice, intent, stripe }: { invoice: InvoiceDto; intent: PaymentIntentResponse; stripe: Stripe }) {
  const t = useAppT();
  const f = useFormatters();
  const finish = useFinish(invoice);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pay = async () => {
    setBusy(true);
    setError(null);
    const result = await stripe.confirmPayment({
      clientSecret: intent.clientSecret,
      confirmParams: { return_url: returnUrl(`/invoices/${invoice.id}/paid`) },
      redirect: 'if_required',
    });
    setBusy(false);
    if (result.error) {
      setError(result.error.message ? t('pay.failed', { reason: result.error.message }) : t('pay.failedGeneric'));
      return;
    }
    const status = result.paymentIntent.status;
    if (status === 'succeeded' || status === 'processing') finish(status, intent.amountCents);
    else setError(t('pay.failedGeneric'));
  };

  return (
    <div className="flex flex-col gap-3">
      {error ? (
        <p role="alert" className="rounded-md border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
          {error}
        </p>
      ) : null}
      <Button size="lg" fullWidth loading={busy} onClick={pay} iconLeft={<Lock aria-hidden />}>
        {busy ? t('pay.processing') : t('pay.submit', { amount: f.money(intent.amountCents) })}
      </Button>
    </div>
  );
}

function NewMethodPay({ invoice, intent, stripe, errorMessage }: { invoice: InvoiceDto; intent: PaymentIntentResponse; stripe: Stripe; errorMessage: (e: unknown) => string }) {
  const { language } = useI18n();
  const { theme } = useTheme();
  return (
    <Elements
      stripe={stripe}
      options={{ clientSecret: intent.clientSecret, appearance: stripeAppearance(theme), locale: stripeLocale(language) }}
    >
      <NewMethodForm invoice={invoice} intent={intent} errorMessage={errorMessage} />
    </Elements>
  );
}

function NewMethodForm({ invoice, intent, errorMessage }: { invoice: InvoiceDto; intent: PaymentIntentResponse; errorMessage: (e: unknown) => string }) {
  const t = useAppT();
  const f = useFormatters();
  const stripe = useStripe();
  const elements = useElements();
  const finish = useFinish(invoice);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!stripe || !elements) return;
    setBusy(true);
    setError(null);
    try {
      const result = await stripe.confirmPayment({
        elements,
        confirmParams: { return_url: returnUrl(`/invoices/${invoice.id}/paid`) },
        redirect: 'if_required',
      });
      if (result.error) {
        // Validation errors show inside the Payment Element; others here.
        if (result.error.type !== 'validation_error') {
          setError(result.error.message ? t('pay.failed', { reason: result.error.message }) : t('pay.failedGeneric'));
        }
        return;
      }
      const status = result.paymentIntent.status;
      if (status === 'succeeded' || status === 'processing') finish(status, intent.amountCents);
      else setError(t('pay.failedGeneric'));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
      <div className="rounded-xl border border-border bg-surface-1 p-4">
        {!ready ? <Skeleton className="h-40 w-full" /> : null}
        <PaymentElement
          onReady={() => setReady(true)}
          options={{ layout: { type: 'tabs', defaultCollapsed: false }, paymentMethodOrder: ['card', 'us_bank_account'] }}
        />
      </div>
      <p className="text-caption text-muted">{t('pay.achNote')}</p>
      {error ? (
        <p role="alert" className="rounded-md border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
          {error}
        </p>
      ) : null}
      <Button type="submit" size="lg" fullWidth loading={busy} disabled={!stripe || !ready} iconLeft={<Lock aria-hidden />}>
        {busy ? t('pay.processing') : t('pay.submit', { amount: f.money(intent.amountCents) })}
      </Button>
    </form>
  );
}
