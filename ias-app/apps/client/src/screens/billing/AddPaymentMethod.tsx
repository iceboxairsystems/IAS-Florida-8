/**
 * Save a card or US bank account with a Stripe SetupIntent (setup mode of the
 * Payment Element). `?return=/membership/join` brings the person back.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import type { Stripe } from '@stripe/stripe-js';
import { Hourglass, Lock } from 'lucide-react';
import type { SetupIntentResponse } from '@ias/shared';
import { Button, Card, Skeleton, useI18n, useTheme, useToast } from '@ias/ui';
import { useConfirmSetup, useSetupIntent } from '../../api/billing';
import { Page } from '../../components/Page';
import { PaymentsUnavailable } from '../../components/PaymentsUnavailable';
import { LoadError, useErrorMessage } from '../../components/QueryState';
import { ApiError } from '../../lib/api';
import { getStripe, returnUrl, stripeAppearance, stripeLocale } from '../../lib/stripe';
import { useAppT } from '../../i18n';

function safeReturn(value: string | null): string {
  return value && value.startsWith('/') && !value.startsWith('//') ? value : '/payment-methods';
}

export function AddPaymentMethodScreen() {
  const t = useAppT();
  const [params] = useSearchParams();
  const back = safeReturn(params.get('return'));
  const setup = useSetupIntent();
  const { mutate } = setup;
  const [stripe, setStripe] = useState<Stripe | null>(null);
  const [stripeError, setStripeError] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    mutate();
  }, [mutate]);

  useEffect(() => {
    if (!setup.data) return;
    getStripe(setup.data.publishableKey)
      .then((s) => (s ? setStripe(s) : setStripeError(true)))
      .catch(() => setStripeError(true));
  }, [setup.data]);

  const unavailable = setup.isError && setup.error instanceof ApiError && setup.error.status === 503;
  return (
    // No "saved securely with Stripe" promise above a notice that online payments are off.
    <Page title={t('addMethod.title')} subtitle={unavailable ? undefined : t('addMethod.subtitle')} backTo={back} width="narrow">
      {setup.isError ? (
        unavailable ? (
          <PaymentsUnavailable />
        ) : (
          <LoadError error={setup.error} onRetry={() => mutate()} />
        )
      ) : stripeError ? (
        <LoadError error={new Error(t('pay.stripeLoadError'))} onRetry={() => window.location.reload()} />
      ) : setup.data && stripe ? (
        <SetupElements setup={setup.data} stripe={stripe} back={back} />
      ) : (
        <div className="flex flex-col gap-3" aria-busy="true">
          <p className="text-sm text-muted">{t('pay.preparing')}</p>
          <Skeleton className="h-56 w-full rounded-xl" />
        </div>
      )}
    </Page>
  );
}

function SetupElements({ setup, stripe, back }: { setup: SetupIntentResponse; stripe: Stripe; back: string }) {
  const { language } = useI18n();
  const { theme } = useTheme();
  return (
    <Elements stripe={stripe} options={{ clientSecret: setup.clientSecret, appearance: stripeAppearance(theme), locale: stripeLocale(language) }}>
      <SetupForm back={back} />
    </Elements>
  );
}

function SetupForm({ back }: { back: string }) {
  const t = useAppT();
  const navigate = useNavigate();
  const toast = useToast();
  const stripe = useStripe();
  const elements = useElements();
  const confirm = useConfirmSetup();
  const errorMessage = useErrorMessage();
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!stripe || !elements) return;
    setBusy(true);
    setError(null);
    try {
      const result = await stripe.confirmSetup({
        elements,
        confirmParams: { return_url: returnUrl(`/payment-methods/return?return=${encodeURIComponent(back)}`) },
        redirect: 'if_required',
      });
      if (result.error) {
        if (result.error.type !== 'validation_error') setError(result.error.message ?? t('pay.failedGeneric'));
        return;
      }
      if (result.setupIntent.status === 'succeeded') {
        await confirm.mutateAsync(result.setupIntent.id);
        toast.success(t('addMethod.saved'));
        navigate(back, { replace: true });
      } else {
        // Bank account waiting for micro-deposits: the webhook saves it later.
        setPending(true);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (pending) {
    return (
      <Card padding="lg" className="flex flex-col items-start gap-3" role="status">
        <Hourglass aria-hidden className="size-8 text-primary" />
        <p className="text-[0.9375rem] text-fg">{t('addMethod.pending')}</p>
        <Button variant="outline" onClick={() => navigate(back, { replace: true })}>
          {t('common.continue')}
        </Button>
      </Card>
    );
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
      <div className="rounded-xl border border-border bg-surface-1 p-4">
        {!ready ? <Skeleton className="h-48 w-full" /> : null}
        <PaymentElement onReady={() => setReady(true)} options={{ layout: 'tabs', paymentMethodOrder: ['card', 'us_bank_account'] }} />
      </div>
      <p className="text-caption text-muted">{t('addMethod.bankNote')}</p>
      {error ? (
        <p role="alert" className="rounded-md border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
          {error}
        </p>
      ) : null}
      <Button type="submit" size="lg" fullWidth loading={busy} disabled={!stripe || !ready} iconLeft={<Lock aria-hidden />}>
        {busy ? t('addMethod.saving') : t('addMethod.save')}
      </Button>
      <p className="flex items-start gap-2 text-caption text-subtle">
        <Lock aria-hidden className="mt-px size-3.5 shrink-0" />
        {t('pay.secure')}
      </p>
    </form>
  );
}

/** Back from a bank's page: Stripe adds ?setup_intent=…&redirect_status=… */
export function SetupReturnScreen() {
  const t = useAppT();
  const navigate = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const confirm = useConfirmSetup();
  const back = safeReturn(params.get('return'));
  const setupIntentId = params.get('setup_intent');
  const status = params.get('redirect_status');
  const done = useRef(false);
  const { mutateAsync } = confirm;

  useEffect(() => {
    if (done.current) return;
    done.current = true;
    if (!setupIntentId || status === 'failed') return;
    mutateAsync(setupIntentId)
      .then(() => {
        toast.success(t('addMethod.saved'));
        navigate(back, { replace: true });
      })
      .catch(() => {
        /* shown below */
      });
  }, [setupIntentId, status, mutateAsync, toast, t, navigate, back]);

  return (
    <Page title={t('addMethod.title')} backTo={back} width="narrow">
      {!setupIntentId || status === 'failed' || confirm.isError ? (
        <LoadError error={confirm.error ?? new Error(t('pay.failedGeneric'))} onRetry={() => navigate(`/payment-methods/new?return=${encodeURIComponent(back)}`)} />
      ) : (
        <div className="flex flex-col gap-3" aria-busy="true">
          <p className="text-sm text-muted">{t('result.checking')}</p>
          <Skeleton className="h-24 w-full rounded-xl" />
        </div>
      )}
    </Page>
  );
}
