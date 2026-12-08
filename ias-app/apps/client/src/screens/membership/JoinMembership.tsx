import { useEffect, useState } from 'react';
import { useBusiness } from '../../api/business';
import { Link, Navigate } from 'react-router';
import { motion } from 'motion/react';
import { CreditCard, House, Landmark, Plus } from 'lucide-react';
import type { MembershipDto } from '@ias/shared';
import { Button, Card, Checkbox, MembershipCard, RadioCards, Skeleton, addressToString, buttonClasses, cn, useFormatters, useI18n } from '@ias/ui';
import { usePaymentMethods } from '../../api/billing';
import { useJoinDeepFreeze, useMemberships } from '../../api/memberships';
import { usePortalMe, useProperties } from '../../api/portal';
import { Rise, Stagger } from '../../components/motion/Reveal';
import { Page } from '../../components/Page';
import { PaymentsUnavailable } from '../../components/PaymentsUnavailable';
import { haptic } from '../../lib/haptics';
import { LoadError, useErrorMessage } from '../../components/QueryState';
import { ApiError } from '../../lib/api';
import { expiryState, paymentMethodLabel } from '../../lib/billing';
import { LINKS } from '../../lib/config';
import { useAppT } from '../../i18n';
import { DeepFreezeBenefits } from './Benefits';

export function JoinMembershipScreen() {
  const business = useBusiness();
  const t = useAppT();
  const f = useFormatters();
  const { language } = useI18n();
  const me = usePortalMe();
  const properties = useProperties();
  const methods = usePaymentMethods();
  const memberships = useMemberships();
  const join = useJoinDeepFreeze();
  const errorMessage = useErrorMessage();
  const [propertyId, setPropertyId] = useState<string | null>(null);
  const [methodId, setMethodId] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [joined, setJoined] = useState<MembershipDto | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  const usable = (methods.data ?? []).filter((m) => (m.type === 'card' || m.type === 'us_bank_account') && expiryState(m) !== 'expired');
  const price = f.money(business.deepFreezeMonthlyCents);

  useEffect(() => {
    if (!propertyId && properties.data?.length) setPropertyId(properties.data[0]!.id);
  }, [properties.data, propertyId]);
  useEffect(() => {
    if (!methodId && usable.length) setMethodId((usable.find((m) => m.isDefault) ?? usable[usable.length - 1])!.id);
  }, [methodId, usable]);

  const current = memberships.data?.find((m) => m.status !== 'canceled');
  if (current && !joined) return <Navigate to={`/memberships/${current.id}`} replace />;

  if (joined) {
    return (
      <Page title={t('mem.title')} width="narrow">
        <Card variant="glass" padding="lg" className="surface-lift aura-ice flex flex-col items-center text-center">
          <motion.div initial={{ y: 24, opacity: 0, rotate: -4, scale: 0.94 }} animate={{ y: 0, opacity: 1, rotate: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 200, damping: 18 }} className="w-full max-w-[360px]">
            <MembershipCard
              plan="deep_freeze"
              status={joined.status}
              memberName={me.data?.customer.displayName ?? ''}
              priceCents={joined.priceCents}
              memberSince={joined.startedAt ?? undefined}
            />
          </motion.div>
          <h2 role="status" className="mt-6 font-display text-title font-normal text-fg">
            {t('mem.join.done.title')}
          </h2>
          <p className="mt-2 max-w-md text-[0.9375rem] text-muted">{t('mem.join.done.body')}</p>
          <Link to={`/memberships/${joined.id}`} className={buttonClasses({ size: 'lg', className: 'mt-6' })}>
            {t('mem.join.done.cta')}
          </Link>
        </Card>
      </Page>
    );
  }

  const property = properties.data?.find((p) => p.id === propertyId);
  const method = usable.find((m) => m.id === methodId);

  const submit = async () => {
    setError(null);
    if (!propertyId || !methodId) return;
    if (!accepted) {
      setError(t('mem.join.mustAccept'));
      return;
    }
    try {
      setJoined(await join.mutateAsync({ propertyId, paymentMethodId: methodId, acceptTerms: true }));
      haptic('success');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      if (e instanceof ApiError && e.status === 503) setUnavailable(true);
      else setError(errorMessage(e));
    }
  };

  return (
    <Page title={t('mem.join.cta')} subtitle={t('mem.join.subtitle')} backTo="/membership" backLabel={t('mem.title')} width="narrow">
      {unavailable ? (
        <PaymentsUnavailable />
      ) : (
        <Stagger stagger={0.08} className="flex flex-col gap-8">
          <Rise>
          <Card variant="glass" padding="lg" className="surface-lift">
            <DeepFreezeBenefits compact />
          </Card>
          </Rise>

          {/* 1. Property */}
          <Step n={1} title={t('mem.join.step.property')}>
            {properties.isPending ? (
              <Skeleton className="h-16 w-full rounded-xl" />
            ) : properties.isError ? (
              <LoadError error={properties.error} onRetry={() => void properties.refetch()} />
            ) : properties.data.length === 0 ? (
              <EmptyStep text={t('mem.join.noProperty')} to="/my-home/new?return=/membership/join" action={t('myHome.addAddress')} />
            ) : (
              <RadioCards
                legend={t('mem.join.step.property')}
                hideLegend
                columns={1}
                value={propertyId}
                onChange={setPropertyId}
                options={properties.data.map((p) => ({ value: p.id, title: p.label || p.line1, description: addressToString(p), icon: House }))}
              />
            )}
          </Step>

          {/* 2. Payment */}
          <Step n={2} title={t('mem.join.step.payment')}>
            {methods.isPending ? (
              <Skeleton className="h-16 w-full rounded-xl" />
            ) : methods.isError ? (
              <LoadError error={methods.error} onRetry={() => void methods.refetch()} />
            ) : usable.length === 0 ? (
              <EmptyStep text={t('mem.join.noMethods')} to="/payment-methods/new?return=/membership/join" action={t('mem.join.addMethod')} />
            ) : (
              <div className="flex flex-col gap-3">
                <RadioCards
                  legend={t('mem.join.step.payment')}
                  hideLegend
                  columns={1}
                  value={methodId}
                  onChange={setMethodId}
                  options={usable.map((m) => ({
                    value: m.id,
                    title: paymentMethodLabel(m, language),
                    icon: m.type === 'us_bank_account' ? Landmark : CreditCard,
                  }))}
                />
                <Link to="/payment-methods/new?return=/membership/join" className="inline-flex min-h-11 items-center gap-1.5 self-start text-sm font-semibold text-primary hover:underline">
                  <Plus aria-hidden className="size-4" />
                  {t('mem.join.addMethod')}
                </Link>
              </div>
            )}
          </Step>

          {/* 3. Review */}
          <Step n={3} title={t('mem.join.step.review')}>
            <div className="surface-lift flex flex-col gap-4 rounded-xl border border-border bg-surface-1 p-4 sm:p-5">
              <p className="text-[1.0625rem] font-semibold text-fg">
                {t('mem.join.summary', { price, address: property ? property.label || property.line1 : '—' })}
              </p>
              <p className="text-sm text-muted">{t('mem.join.firstCharge')}</p>
              <div className="rounded-lg border border-border bg-surface-2/60 p-3.5">
                <Checkbox
                  label={t('mem.join.terms', { price, method: method ? paymentMethodLabel(method, language) : t('mem.join.yourMethod') })}
                  checked={accepted}
                  onChange={(e) => {
                    setAccepted(e.target.checked);
                    setError(null);
                  }}
                  disabled={!method || !property}
                />
                <a href={LINKS.membershipTerms} target="_blank" rel="noreferrer" className="mt-1 inline-flex min-h-11 items-center text-caption font-semibold text-primary hover:underline">
                  {t('mem.join.termsLink')}
                </a>
              </div>
              {error ? (
                <p role="alert" className="text-sm font-semibold text-danger">
                  {error}
                </p>
              ) : null}
              <Button size="lg" fullWidth loading={join.isPending} disabled={!method || !property} onClick={submit}>
                {t('mem.join.submit', { price: price.replace(/\.00$/, '') })}
              </Button>
              <p className="text-caption text-subtle">{t('mem.fine')}</p>
            </div>
          </Step>
        </Stagger>
      )}
    </Page>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <Rise as="section" aria-labelledby={`join-step-${n}`} className="flex flex-col gap-3">
      <h2 id={`join-step-${n}`} className="flex items-center gap-3 font-display text-heading font-normal text-fg">
        <span className="grid size-8 place-items-center rounded-full bg-primary/15 font-sans text-sm font-bold text-primary">{n}</span>
        {title}
      </h2>
      {children}
    </Rise>
  );
}

function EmptyStep({ text, to, action }: { text: string; to: string; action: string }) {
  return (
    <div className={cn('flex flex-col items-start gap-3 rounded-xl border border-dashed border-border-strong/60 p-4')}>
      <p className="text-sm text-muted">{text}</p>
      <Link to={to} className={buttonClasses({ variant: 'secondary', size: 'sm' })}>
        <Plus aria-hidden />
        {action}
      </Link>
    </div>
  );
}
