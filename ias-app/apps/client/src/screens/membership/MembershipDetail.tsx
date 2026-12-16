import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { AlertTriangle, CalendarCheck2, CalendarClock, CircleCheck, CreditCard, Info, Plus } from 'lucide-react';
import { MEMBERSHIP_CANCEL_REASONS, type MembershipCancelReason, type MembershipDto } from '@ias/shared';
import {
  Button,
  Card,
  Dialog,
  MembershipCard,
  RadioCards,
  Select,
  Skeleton,
  Textarea,
  addressToString,
  buttonClasses,
  cn,
  useFormatters,
  useI18n,
  useNow,
  useToast,
} from '@ias/ui';
import { usePaymentMethods } from '../../api/billing';
import { useCancelMembership, useChangeMembershipMethod, useMembership } from '../../api/memberships';
import { usePortalMe } from '../../api/portal';
import { FadeUp, Rise, Stagger } from '../../components/motion/Reveal';
import { Page, Section } from '../../components/Page';
import { LoadError, useErrorMessage } from '../../components/QueryState';
import { expiryState, paymentMethodLabel } from '../../lib/billing';
import { COMPANY, telHref } from '../../lib/config';
import { membershipChargeDate, membershipMissingPayment, membershipVisitStats } from '../../lib/membership';
import { useAppT } from '../../i18n';
import { DeepFreezeBenefits } from './Benefits';

export function MembershipDetailScreen() {
  const { id } = useParams();
  const t = useAppT();
  const query = useMembership(id);
  if (query.isPending) {
    return (
      <Page title={t('mem.title')} width="medium">
        <Skeleton className="aspect-[1.586] w-full max-w-[420px] rounded-[22px]" />
      </Page>
    );
  }
  if (query.isError) {
    return (
      <Page title={t('mem.title')}>
        <LoadError error={query.error} onRetry={() => void query.refetch()} missingTitle={t('mem.notFound')} />
      </Page>
    );
  }
  return <MembershipView membership={query.data} />;
}

function MembershipView({ membership: m }: { membership: MembershipDto }) {
  const t = useAppT();
  const f = useFormatters();
  const { language } = useI18n();
  const now = useNow();
  const navigate = useNavigate();
  const me = usePortalMe();
  const methods = usePaymentMethods();
  const [canceling, setCanceling] = useState(false);
  const [changing, setChanging] = useState(false);
  const deepFreeze = m.plan === 'deep_freeze';
  const canceled = m.status === 'canceled';
  const troubled = m.status === 'past_due' || m.status === 'paused';
  const visits = [...m.visits].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const chargeDate = membershipChargeDate(m);
  // Nothing to charge on the next billing date: warn now, and lead straight to the fix.
  const missingPayment = membershipMissingPayment(m);
  const usableMethods = (methods.data ?? []).filter((x) => (x.type === 'card' || x.type === 'us_bank_account') && expiryState(x) !== 'expired');
  const addOrChooseMethod = () => {
    if (usableMethods.length) setChanging(true);
    else void navigate(`/payment-methods/new?return=/memberships/${m.id}`);
  };

  return (
    <Page title={t('mem.title')} eyebrow={t(`membership.${m.plan}`)} subtitle={m.property ? addressToString(m.property) : undefined} width="medium">
      <div className="grid gap-8 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)] lg:items-start">
        <FadeUp className="aura-ice flex flex-col gap-4">
          <MembershipCard
            plan={m.plan}
            status={m.status}
            memberName={me.data?.customer.displayName ?? me.data?.user.name ?? ''}
            propertyName={m.property?.label ?? undefined}
            memberSince={m.startedAt ?? m.createdAt}
            priceCents={m.priceCents}
            interval={m.billingInterval === 'quarter' ? 'quarter' : 'month'}
            nextVisit={m.nextMaintenanceDue ?? undefined}
            visits={membershipVisitStats(m, now)}
          />
          {m.benefitsActive && !canceled ? (
            <p className="flex items-center gap-2 text-sm font-semibold text-success">
              <CircleCheck aria-hidden className="size-4" />
              {t('mem.benefitsActive')}
            </p>
          ) : null}
        </FadeUp>

        <Stagger stagger={0.07} delay={0.1} className="flex min-w-0 flex-col gap-6">
          {troubled ? (
            <Rise>
            <Card className="flex flex-col gap-3 border-danger/40 bg-danger/8">
              <p className="flex items-start gap-2 text-sm font-semibold text-fg">
                <AlertTriangle aria-hidden className="mt-0.5 size-4.5 shrink-0 text-danger" />
                {m.benefitsActive ? t('mem.pastDue') : t('mem.benefitsPaused')}
              </p>
              <Button size="sm" variant="secondary" className="self-start" onClick={() => setChanging(true)} iconLeft={<CreditCard aria-hidden />}>
                {t('mem.changePayment')}
              </Button>
            </Card>
            </Rise>
          ) : null}
          {missingPayment ? (
            <Rise>
            <Card role="status" className="flex flex-col gap-3 border-warning/40 bg-warning/8">
              <p className="flex items-start gap-2 text-sm font-semibold text-fg">
                <AlertTriangle aria-hidden className="mt-0.5 size-4.5 shrink-0 text-warning" />
                {chargeDate ? t('mem.noPayment.body', { date: f.date(chargeDate, 'medium') }) : t('mem.noPayment.bodyNoDate')}
              </p>
              <Button size="sm" className="self-start" onClick={addOrChooseMethod} loading={methods.isPending} iconLeft={<CreditCard aria-hidden />}>
                {usableMethods.length ? t('mem.noPayment.choose') : t('mem.join.addMethod')}
              </Button>
            </Card>
            </Rise>
          ) : null}
          {m.cancelAtPeriodEnd && !canceled && m.currentPeriodEnd ? (
            <Card variant="outline" className="flex items-start gap-2 text-sm text-fg">
              <Info aria-hidden className="mt-0.5 size-4.5 shrink-0 text-info" />
              {t('mem.endsOn', { date: f.date(m.currentPeriodEnd, 'long') })}
            </Card>
          ) : null}
          {canceled ? (
            <Card variant="outline" className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted">
              {t('mem.canceledOn', { date: f.date(m.canceledAt ?? m.createdAt, 'long') })}
              {deepFreeze ? (
                <Link to="/membership/join" className={buttonClasses({ size: 'sm' })}>
                  {t('mem.rejoin')}
                </Link>
              ) : null}
            </Card>
          ) : null}

          <Rise>
          <Card padding="none" className="surface-lift">
            <dl className="grid grid-cols-1 divide-y divide-border sm:grid-cols-2 sm:divide-y-0">
              <Fact label={m.startedAt ? t('mem.since') : t('mem.startsOn')} value={m.startedAt ? f.date(m.startedAt, 'long') : m.firstChargeAt ? f.date(m.firstChargeAt, 'long') : '—'} />
              {!canceled && !m.cancelAtPeriodEnd && chargeDate ? (
                <Fact label={t('mem.nextCharge')} value={t('mem.nextChargeValue', { amount: f.money(m.priceCents), date: f.date(chargeDate, 'medium') })} />
              ) : null}
              {m.nextMaintenanceDue ? <Fact label={t('mem.nextTuneup')} value={f.date(m.nextMaintenanceDue, 'long')} /> : null}
              {m.lastMaintenanceAt ? <Fact label={t('mem.lastTuneup')} value={f.date(m.lastMaintenanceAt, 'long')} /> : null}
            </dl>
          </Card>
          </Rise>

          {visits.length ? (
            <Rise>
            <Section title={t('mem.visits')} id="tuneups">
              <ul className="surface-lift flex flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface-1">
                {visits.map((visit) => (
                  <li key={visit.id} className="flex min-h-16 items-center gap-3 px-4 py-3">
                    <span className={cn('grid size-9 shrink-0 place-items-center rounded-full', visit.completedAt ? 'bg-success/15 text-success' : 'bg-primary/12 text-primary')}>
                      {visit.completedAt ? <CalendarCheck2 aria-hidden className="size-4.5" /> : <CalendarClock aria-hidden className="size-4.5" />}
                    </span>
                    <span className="min-w-0 flex-1 text-sm font-semibold text-fg">
                      {visit.completedAt ? t('mem.visitDone', { date: f.date(visit.completedAt, 'medium') }) : t('mem.visitDue', { date: f.date(visit.dueDate, 'medium') })}
                    </span>
                    {visit.jobId ? (
                      <Link to={`/visits/${visit.jobId}`} className={buttonClasses({ variant: 'ghost', size: 'sm' })}>
                        {t('visits.open')}
                      </Link>
                    ) : !visit.completedAt && !canceled ? (
                      <Link to={`/request?kind=maintenance${m.property ? `&property=${m.property.id}` : ''}`} className={buttonClasses({ variant: 'secondary', size: 'sm' })}>
                        {t('mem.visitBook')}
                      </Link>
                    ) : null}
                  </li>
                ))}
              </ul>
            </Section>
            </Rise>
          ) : null}

          {!canceled ? (
            <Rise>
            <Section title={t('mem.payment')} id="payment">
              <div className="surface-lift flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface-1 p-4">
                <CreditCard aria-hidden className="size-5 text-subtle" />
                <span className="min-w-0 flex-1 font-semibold text-fg tabular-nums">
                  {m.paymentMethod ? paymentMethodLabel({ type: m.paymentMethod.type, brand: m.paymentMethod.brand, last4: m.paymentMethod.last4 }, language) : t('mem.noPayment')}
                </span>
                {deepFreeze ? (
                  <Button variant={m.paymentMethod ? 'ghost' : 'secondary'} size="sm" className="ml-auto" onClick={m.paymentMethod ? () => setChanging(true) : addOrChooseMethod}>
                    {m.paymentMethod ? t('mem.changePayment') : t('mem.addPayment')}
                  </Button>
                ) : null}
              </div>
            </Section>
            </Rise>
          ) : null}

          {deepFreeze ? (
            <Rise>
            <Section title={t('mem.benefits')} id="benefits">
              <DeepFreezeBenefits />
            </Section>
            </Rise>
          ) : null}

          {!canceled && !m.cancelAtPeriodEnd ? (
            deepFreeze ? (
              <Rise className="border-t border-border pt-5">
                <Button variant="outline" onClick={() => setCanceling(true)} className="text-danger">
                  {t('mem.cancel')}
                </Button>
              </Rise>
            ) : (
              <p className="text-sm text-muted">
                {t('mem.glacier.office')}{' '}
                <a href={telHref()} className="font-semibold text-primary tabular-nums hover:underline">
                  {f.phone(COMPANY.phone)}
                </a>
              </p>
            )
          ) : null}
        </Stagger>
      </div>
      <CancelDialog membership={m} open={canceling} onClose={() => setCanceling(false)} />
      <ChangeMethodDialog membership={m} open={changing} onClose={() => setChanging(false)} />
    </Page>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-4 py-3.5">
      <dt className="text-[0.6875rem] font-semibold tracking-wide text-subtle uppercase">{label}</dt>
      <dd className="mt-0.5 text-[0.9375rem] font-semibold text-fg">{value}</dd>
    </div>
  );
}

/** Two taps: "Cancel membership" → "Yes, cancel". The reason is optional. */
function CancelDialog({ membership: m, open, onClose }: { membership: MembershipDto; open: boolean; onClose: () => void }) {
  const t = useAppT();
  const f = useFormatters();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const cancel = useCancelMembership(m.id);
  const [reason, setReason] = useState<MembershipCancelReason | ''>('');
  const [comment, setComment] = useState('');
  const beforeFirstCharge = m.status === 'pending' && !m.startedAt;
  const endDate = m.currentPeriodEnd ? f.date(m.currentPeriodEnd, 'long') : '';

  return (
    <Dialog
      open={open}
      onClose={cancel.isPending ? () => {} : onClose}
      title={t('mem.cancel.title')}
      description={beforeFirstCharge || !endDate ? t('mem.cancel.bodyBeforeCharge') : t('mem.cancel.body', { date: endDate })}
      role="alertdialog"
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={cancel.isPending}>
            {t('mem.cancel.keep')}
          </Button>
          <Button
            variant="danger"
            loading={cancel.isPending}
            onClick={async () => {
              try {
                const updated = await cancel.mutateAsync({ reason: reason || undefined, comment: comment.trim() || undefined });
                toast.success(
                  updated.status === 'canceled' || !updated.currentPeriodEnd
                    ? t('mem.cancel.doneNow')
                    : t('mem.cancel.done', { date: f.date(updated.currentPeriodEnd, 'long') }),
                );
                onClose();
              } catch (error) {
                toast.error(errorMessage(error));
              }
            }}
          >
            {t('mem.cancel.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Select
          label={t('mem.cancel.reason')}
          value={reason}
          onChange={(e) => setReason(e.target.value as MembershipCancelReason | '')}
          placeholder="—"
          options={MEMBERSHIP_CANCEL_REASONS.map((r) => ({ value: r, label: t(`mem.cancel.reason.${r}`) }))}
        />
        {reason ? <Textarea label={t('mem.cancel.comment')} value={comment} onChange={(e) => setComment(e.target.value)} rows={2} maxLength={1000} /> : null}
      </div>
    </Dialog>
  );
}

function ChangeMethodDialog({ membership: m, open, onClose }: { membership: MembershipDto; open: boolean; onClose: () => void }) {
  const t = useAppT();
  const { language } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const methods = usePaymentMethods();
  const change = useChangeMembershipMethod(m.id);
  const [selected, setSelected] = useState<string | null>(m.paymentMethod?.id ?? null);
  const usable = (methods.data ?? []).filter((x) => (x.type === 'card' || x.type === 'us_bank_account') && expiryState(x) !== 'expired');

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('mem.changePayment.title')}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            loading={change.isPending}
            disabled={!selected || selected === m.paymentMethod?.id}
            onClick={async () => {
              if (!selected) return;
              try {
                await change.mutateAsync(selected);
                toast.success(t('mem.changePayment.done'));
                onClose();
              } catch (error) {
                toast.error(errorMessage(error));
              }
            }}
          >
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {methods.isPending ? (
          <Skeleton className="h-16 w-full rounded-xl" />
        ) : usable.length ? (
          <RadioCards
            legend={t('mem.changePayment.title')}
            hideLegend
            columns={1}
            value={selected}
            onChange={setSelected}
            options={usable.map((x) => ({ value: x.id, title: paymentMethodLabel(x, language), icon: CreditCard }))}
          />
        ) : null}
        <Link to={`/payment-methods/new?return=/memberships/${m.id}`} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-primary hover:underline">
          <Plus aria-hidden className="size-4" />
          {t('mem.join.addMethod')}
        </Link>
      </div>
    </Dialog>
  );
}
