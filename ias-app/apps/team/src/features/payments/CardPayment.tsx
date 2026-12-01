/**
 * Card (or bank) payment on the technician's phone with Stripe's Payment
 * Element. Loaded lazily: Stripe.js is only fetched when someone picks "Card".
 */
import { useEffect, useState, type FormEvent } from 'react';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
// /pure: Stripe.js is only downloaded when loadStripe() runs (after the API returned a key).
import { loadStripe } from '@stripe/stripe-js/pure';
import type { Appearance, Stripe } from '@stripe/stripe-js';
import { CreditCard, Lock, WifiOff } from 'lucide-react';
import { Button, Skeleton, useFormatters, useTheme } from '@ias/ui';
import { ApiError } from '../../lib/api';
import { createPaymentIntent } from './api';
import { usePaymentsT } from './i18n';

const stripeByKey = new Map<string, Promise<Stripe | null>>();
function stripeFor(key: string): Promise<Stripe | null> {
  let promise = stripeByKey.get(key);
  if (!promise) {
    promise = loadStripe(key).catch(() => {
      stripeByKey.delete(key);
      return null;
    });
    stripeByKey.set(key, promise);
  }
  return promise;
}

/**
 * One payment intent per invoice and attempt, even when React mounts the
 * effect twice (StrictMode) or the person flips between Card and Cash.
 */
const intents = new Map<string, ReturnType<typeof createPaymentIntent>>();
function intentFor(invoiceId: string, attempt: number) {
  const key = `${invoiceId}:${attempt}`;
  let promise = intents.get(key);
  if (!promise) {
    promise = createPaymentIntent(invoiceId);
    intents.set(key, promise);
    // A fresh intent next time the dialog opens (the balance may have changed).
    promise
      .finally(() => window.setTimeout(() => intents.delete(key), 30_000))
      .catch(() => undefined);
  }
  return promise;
}

export type CardOutcome = { status: 'succeeded' | 'processing'; amountCents: number };

export interface CardPaymentProps {
  invoiceId: string;
  onSuccess: (outcome: CardOutcome) => void;
  /** Online payments aren't set up (503): offer cash or check instead. */
  onUnavailable: () => void;
}

type State =
  | { phase: 'loading' }
  | { phase: 'ready'; stripe: Stripe; clientSecret: string; amountCents: number }
  | { phase: 'unavailable' }
  | { phase: 'error'; message: string };

function useAppearance(): Appearance {
  const { theme } = useTheme();
  const sol = theme === 'sol';
  return {
    theme: sol ? 'stripe' : 'night',
    variables: {
      colorPrimary: sol ? '#0369a1' : '#7dd3fc',
      colorBackground: sol ? '#ffffff' : '#0a1929',
      colorText: sol ? '#040a12' : '#f3f7fc',
      colorTextSecondary: sol ? '#2b3a4c' : '#a3b3c6',
      colorDanger: sol ? '#be123c' : '#fb7185',
      fontFamily: 'Manrope Variable, Manrope, system-ui, sans-serif',
      fontSizeBase: '16px',
      borderRadius: '14px',
      spacingUnit: '5px',
    },
    rules: {
      '.Input': { padding: '14px', border: `1px solid ${sol ? '#7b8ca2' : '#506a87'}` },
      '.Tab': { padding: '14px' },
    },
  };
}

export default function CardPayment({ invoiceId, onSuccess, onUnavailable }: CardPaymentProps) {
  const t = usePaymentsT();
  const appearance = useAppearance();
  const [state, setState] = useState<State>({ phase: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setState({ phase: 'loading' });
    (async () => {
      try {
        const intent = await intentFor(invoiceId, attempt);
        const stripe = await stripeFor(intent.publishableKey);
        if (!alive) return;
        if (!stripe) {
          setState({ phase: 'error', message: t('payments.card.loadFailed') });
          return;
        }
        setState({
          phase: 'ready',
          stripe,
          clientSecret: intent.clientSecret,
          amountCents: intent.amountCents,
        });
      } catch (error) {
        if (!alive) return;
        if (error instanceof ApiError && error.status === 503) {
          setState({ phase: 'unavailable' });
          return;
        }
        setState({
          phase: 'error',
          message: error instanceof ApiError ? error.message : t('payments.card.loadFailed'),
        });
      }
    })();
    return () => {
      alive = false;
    };
  }, [invoiceId, attempt, t]);

  if (state.phase === 'loading') {
    return (
      <div
        className="flex flex-col gap-3"
        aria-busy="true"
        aria-label={t('payments.card.preparing')}
      >
        <Skeleton className="h-12 rounded-md" />
        <div className="grid grid-cols-2 gap-3">
          <Skeleton className="h-12 rounded-md" />
          <Skeleton className="h-12 rounded-md" />
        </div>
        <Skeleton className="h-13 rounded-pill" />
      </div>
    );
  }
  if (state.phase === 'unavailable') {
    return (
      <div className="flex flex-col items-center gap-3 rounded-xl border border-warning/30 bg-warning/10 px-5 py-6 text-center">
        <span className="grid size-12 place-items-center rounded-full bg-warning/15 text-warning">
          <CreditCard aria-hidden className="size-6" />
        </span>
        <div>
          <p className="font-bold text-fg">{t('payments.card.unavailableTitle')}</p>
          <p className="mt-1 text-sm text-muted">{t('payments.card.unavailableBody')}</p>
        </div>
        <Button variant="secondary" onClick={onUnavailable}>
          {t('payments.card.useCash')}
        </Button>
      </div>
    );
  }
  if (state.phase === 'error') {
    return (
      <div
        role="alert"
        className="flex flex-col items-center gap-3 rounded-xl border border-danger/30 bg-danger/10 px-5 py-6 text-center"
      >
        <span className="grid size-12 place-items-center rounded-full bg-danger/15 text-danger">
          <WifiOff aria-hidden className="size-6" />
        </span>
        <p className="text-sm text-fg">{state.message}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
            {t('payments.common.retry')}
          </Button>
          <Button variant="ghost" onClick={onUnavailable}>
            {t('payments.card.useCash')}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <Elements stripe={state.stripe} options={{ clientSecret: state.clientSecret, appearance }}>
      <CheckoutForm amountCents={state.amountCents} onSuccess={onSuccess} />
    </Elements>
  );
}

function CheckoutForm({
  amountCents,
  onSuccess,
}: {
  amountCents: number;
  onSuccess: (outcome: CardOutcome) => void;
}) {
  const t = usePaymentsT();
  const f = useFormatters();
  const stripe = useStripe();
  const elements = useElements();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!stripe || !elements) return;
    setBusy(true);
    setError(null);
    try {
      const result = await stripe.confirmPayment({
        elements,
        redirect: 'if_required',
        confirmParams: { return_url: window.location.href },
      });
      if (result.error) {
        setError(result.error.message ?? t('payments.card.declined'));
        return;
      }
      const status = result.paymentIntent?.status;
      if (status === 'succeeded' || status === 'processing') onSuccess({ status, amountCents });
      else setError(t('payments.card.notCompleted'));
    } catch {
      setError(t('payments.card.declined'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div className="min-h-[120px]">
        <PaymentElement
          onReady={() => setReady(true)}
          onLoadError={() => setError(t('payments.card.loadFailed'))}
          options={{ layout: 'tabs', wallets: { applePay: 'auto', googlePay: 'auto' } }}
        />
      </div>
      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-sm font-semibold text-danger"
        >
          {error}
        </p>
      ) : null}
      <Button
        type="submit"
        size="lg"
        fullWidth
        loading={busy}
        disabled={!stripe || !ready}
        iconLeft={<Lock aria-hidden />}
        className="h-14"
      >
        {t('payments.card.charge', { amount: f.money(amountCents) })}
      </Button>
      <p className="text-center text-caption text-subtle">{t('payments.card.secure')}</p>
    </form>
  );
}
