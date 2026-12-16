import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { CreditCard, Landmark, Plus, Repeat, Snowflake, Trash2, Wallet } from 'lucide-react';
import { AUTOPAY_AUTHORIZATION_TEXT, type SavedPaymentMethodDto } from '@ias/shared';
import { Badge, Button, Card, Checkbox, ConfirmDialog, EmptyState, Skeleton, buttonClasses, cn, useFormatters, useI18n, useToast } from '@ias/ui';
import { useAutopay, usePaymentMethods, useRemovePaymentMethod } from '../../api/billing';
import { IconTile } from '../../components/IconTile';
import { Rise, Stagger } from '../../components/motion/Reveal';
import { Page, Section } from '../../components/Page';
import { LoadError, useErrorMessage } from '../../components/QueryState';
import { expiryLabel, expiryState, paymentMethodLabel } from '../../lib/billing';
import { LINKS } from '../../lib/config';
import { useAppT } from '../../i18n';

export function PaymentMethodsScreen() {
  const t = useAppT();
  const query = usePaymentMethods();
  return (
    <Page
      title={t('methods.title')}
      subtitle={t('methods.subtitle')}
      backTo="/billing"
      backLabel={t('billing.title')}
      width="narrow"
      actions={
        query.data?.length ? (
          <Link to="/payment-methods/new" className={buttonClasses({ variant: 'outline' })}>
            <Plus aria-hidden />
            {t('methods.add')}
          </Link>
        ) : undefined
      }
    >
      {query.isPending ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-20 w-full rounded-xl" />
          <Skeleton className="h-48 w-full rounded-xl" />
        </div>
      ) : query.isError ? (
        <LoadError error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      ) : (
        <div className="flex flex-col gap-8">
          {query.data.length === 0 ? (
            <Card variant="outline">
              <EmptyState
                icon={Wallet}
                title={t('methods.empty.title')}
                description={t('methods.empty.body')}
                action={
                  <Link to="/payment-methods/new" className={buttonClasses({})}>
                    <Plus aria-hidden />
                    {t('methods.add')}
                  </Link>
                }
              />
            </Card>
          ) : (
            <Stagger as="ul" className="flex flex-col gap-3">
              {query.data.map((method) => (
                <MethodCard key={method.id} method={method} />
              ))}
            </Stagger>
          )}
          <AutopaySection methods={query.data} />
        </div>
      )}
    </Page>
  );
}

function MethodCard({ method }: { method: SavedPaymentMethodDto }) {
  const t = useAppT();
  const f = useFormatters();
  const { language } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const remove = useRemovePaymentMethod();
  const [confirming, setConfirming] = useState(false);
  const bank = method.type === 'us_bank_account';
  const expiry = expiryLabel(method);
  const state = expiryState(method);
  const label = paymentMethodLabel(method, language);

  return (
    <Rise as="li" className="surface-lift flex flex-col gap-3 rounded-xl border border-border bg-surface-1 p-4">
      <div className="flex items-center gap-3.5">
        <IconTile tone={bank ? 'mint' : 'indigo'}>{bank ? <Landmark aria-hidden /> : <CreditCard aria-hidden />}</IconTile>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-fg tabular-nums">{label}</p>
          <p className={cn('text-caption', state === 'expired' ? 'font-semibold text-danger' : state === 'soon' ? 'text-warning' : 'text-muted')}>
            {bank
              ? t('methods.bank')
              : expiry
                ? state === 'expired'
                  ? t('methods.expired', { date: expiry })
                  : state === 'soon'
                    ? t('methods.expiresSoon', { date: expiry })
                    : t('methods.expires', { date: expiry })
                : t('methods.addedOn', { date: f.date(method.createdAt, 'medium') })}
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          iconLeft={<Trash2 aria-hidden />}
          onClick={() => setConfirming(true)}
          disabled={method.usedByMembership}
          aria-label={`${t('methods.remove')} ${label}`}
        >
          <span className="hidden sm:inline">{t('methods.remove')}</span>
        </Button>
      </div>
      {method.isDefault || method.autopayEnabled || method.usedByMembership ? (
        <div className="flex flex-wrap gap-1.5">
          {method.isDefault ? <Badge size="sm">{t('methods.default')}</Badge> : null}
          {method.autopayEnabled ? (
            <Badge size="sm" tone="primary" icon={Repeat}>
              {t('methods.autopay')}
            </Badge>
          ) : null}
          {method.usedByMembership ? (
            <Badge size="sm" tone="info" icon={Snowflake}>
              {t('methods.membership')}
            </Badge>
          ) : null}
        </div>
      ) : null}
      {method.usedByMembership ? <p className="text-caption text-muted">{t('methods.remove.blocked')}</p> : null}
      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title={t('methods.remove.title', { method: label })}
        description={t('methods.remove.body')}
        confirmLabel={t('methods.remove.confirm')}
        danger
        onConfirm={async () => {
          try {
            await remove.mutateAsync(method.id);
            toast.success(t('methods.remove.done'));
            setConfirming(false);
          } catch (error) {
            toast.error(errorMessage(error));
          }
        }}
      />
    </Rise>
  );
}

function AutopaySection({ methods }: { methods: SavedPaymentMethodDto[] }) {
  const t = useAppT();
  const f = useFormatters();
  const { language } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const autopay = useAutopay();
  const usable = methods.filter((m) => (m.type === 'card' || m.type === 'us_bank_account') && expiryState(m) !== 'expired');
  const active = methods.find((m) => m.autopayEnabled);
  const [methodId, setMethodId] = useState<string>('');
  const [accepted, setAccepted] = useState(false);
  const [acceptError, setAcceptError] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);

  useEffect(() => {
    if (!methodId && usable.length) setMethodId((usable.find((m) => m.isDefault) ?? usable[0])!.id);
  }, [methodId, usable]);

  const turnOn = async () => {
    if (!accepted) {
      setAcceptError(true);
      return;
    }
    try {
      await autopay.mutateAsync({ paymentMethodId: methodId, enabled: true, acceptTerms: true });
      toast.success(t('autopay.onDone'));
      setAccepted(false);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  return (
    <Section title={t('autopay.title')} id="autopay">
      <Card variant={active ? 'glass' : 'surface'} padding="lg" className={active ? 'surface-lift aura-ice' : 'surface-lift'}>
        {active ? (
          <div className="flex flex-col gap-4">
            <div className="flex items-start gap-3.5">
              <IconTile tone="ice">
                <Repeat aria-hidden />
              </IconTile>
              <div className="min-w-0">
                <p className="font-display text-[1.25rem] font-normal text-fg">{t('autopay.on')}</p>
                <p className="mt-1 text-sm leading-relaxed text-muted">{t('autopay.onBody', { method: paymentMethodLabel(active, language) })}</p>
                {active.autopayAuthorizedAt ? (
                  <p className="mt-1 text-caption text-subtle">{t('autopay.since', { date: f.dateTime(active.autopayAuthorizedAt) })}</p>
                ) : null}
              </div>
            </div>
            <Button variant="outline" onClick={() => setConfirmOff(true)} className="self-start">
              {t('autopay.turnOff')}
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            <div className="flex items-start gap-3.5">
              <IconTile tone="slate">
                <Repeat aria-hidden />
              </IconTile>
              <div>
                <p className="font-display text-[1.25rem] font-normal text-fg">{t('autopay.off')}</p>
                <p className="mt-1 text-sm text-muted">{t('autopay.offBody')}</p>
              </div>
            </div>
            {usable.length === 0 ? (
              <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-border-strong/60 p-4">
                <p className="text-sm text-muted">{t('autopay.needMethod')}</p>
                {/* With no methods at all, the empty state above already offers to add one. */}
                {methods.length ? (
                  <Link to="/payment-methods/new" className={buttonClasses({ variant: 'secondary', size: 'sm' })}>
                    <Plus aria-hidden />
                    {t('methods.add')}
                  </Link>
                ) : null}
              </div>
            ) : (
              <>
                {usable.length > 1 ? (
                  <fieldset className="flex flex-col gap-2">
                    <legend className="mb-2 text-sm font-semibold text-fg">{t('autopay.choose')}</legend>
                    {usable.map((m) => (
                      <label
                        key={m.id}
                        className={cn(
                          'flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border px-3.5 py-2.5 text-sm font-semibold tabular-nums',
                          methodId === m.id ? 'border-primary bg-primary/6 text-fg' : 'border-border text-muted',
                        )}
                      >
                        <input type="radio" name="autopay-method" checked={methodId === m.id} onChange={() => setMethodId(m.id)} className="size-4 accent-[var(--ias-primary)]" />
                        {paymentMethodLabel(m, language)}
                      </label>
                    ))}
                  </fieldset>
                ) : null}
                <div className="rounded-lg border border-border bg-surface-2/60 p-3.5">
                  <p className="mb-2 text-[0.6875rem] font-semibold tracking-wide text-subtle uppercase">{t('autopay.authorize')}</p>
                  <Checkbox
                    label={AUTOPAY_AUTHORIZATION_TEXT[language]}
                    checked={accepted}
                    onChange={(e) => {
                      setAccepted(e.target.checked);
                      setAcceptError(false);
                    }}
                    error={acceptError ? t('autopay.mustAccept') : undefined}
                  />
                  <a href={LINKS.paymentTerms} target="_blank" rel="noreferrer" className="mt-2 inline-flex min-h-11 items-center text-caption font-semibold text-primary hover:underline">
                    {t('autopay.terms')}
                  </a>
                </div>
                <Button size="lg" onClick={turnOn} loading={autopay.isPending} disabled={!methodId} className="self-start" iconLeft={<Repeat aria-hidden />}>
                  {t('autopay.turnOn')}
                </Button>
              </>
            )}
          </div>
        )}
        <p className="mt-5 border-t border-border pt-3 text-caption text-subtle">{t('autopay.membershipNote')}</p>
      </Card>
      <ConfirmDialog
        open={confirmOff}
        onClose={() => setConfirmOff(false)}
        title={t('autopay.offConfirm.title')}
        description={t('autopay.offConfirm.body')}
        confirmLabel={t('autopay.turnOff')}
        onConfirm={async () => {
          if (!active) return;
          try {
            await autopay.mutateAsync({ paymentMethodId: active.id, enabled: false });
            toast.success(t('autopay.offDone'));
            setConfirmOff(false);
          } catch (error) {
            toast.error(errorMessage(error));
          }
        }}
      />
    </Section>
  );
}
