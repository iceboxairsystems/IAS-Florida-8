import { useState } from 'react';
import { useParams } from 'react-router';
import { CalendarPlus, CheckCircle2, CircleDashed, CreditCard, Pencil, ShieldCheck, XCircle } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Dialog,
  ErrorState,
  Input,
  MembershipCard,
  PageHeader,
  RadioCards,
  Select,
  Skeleton,
  StatusPill,
  Textarea,
  useFormatters,
  useToast,
} from '@ias/ui';
import { GLACIER_BILLING_INTERVALS, VISITS_PER_YEAR_OPTIONS, type GlacierBillingInterval, type TeamMembershipDto } from '@ias/shared';
import { useMembership, useMembershipActions } from '../../api/memberships';
import { useWho } from '../../auth/AuthProvider';
import { hasPermission } from '../../auth/logic';
import { LinkButton } from '../../components/LinkButton';
import { errorMessage, isNotFound } from '../../lib/errors';
import { centsToInput, parseCentsInput } from '../../lib/money';
import { usePageTitle } from '../../lib/title';
import { useBack } from '../../lib/useBack';
import { NotFoundPage } from '../../shell/guards';
import { useAppT, useIntervalLabel } from '../../i18n';

export function MembershipDetailPage() {
  const { id = '' } = useParams();
  const t = useAppT();
  const membership = useMembership(id);
  const back = useBack('/memberships', t('nav.memberships'));
  usePageTitle(membership.data ? `${t(`membership.${membership.data.plan}`)} · ${membership.data.customerName}` : t('nav.memberships'));
  if (membership.isError && isNotFound(membership.error)) return <NotFoundPage />;
  if (membership.isError && !membership.data)
    return (
      <>
        <PageHeader back={back} title={t('nav.memberships')} />
        <ErrorState onRetry={() => void membership.refetch()} />
      </>
    );
  if (!membership.data)
    return (
      <>
        <PageHeader back={back} title={<Skeleton className="h-9 w-64" />} />
        <Skeleton className="h-80 w-full rounded-xl" />
      </>
    );
  return <MembershipView m={membership.data} back={back} />;
}

function MembershipView({ m, back }: { m: TeamMembershipDto; back: ReturnType<typeof useBack> }) {
  const t = useAppT();
  const f = useFormatters();
  const who = useWho();
  const intervalLabel = useIntervalLabel();
  const canManage = hasPermission(who, 'memberships.manage');
  // Ending a membership and changing an agreement's price or billing are the owner's call (memberships.terms).
  const canTerms = hasPermission(who, 'memberships.terms');
  const [dialog, setDialog] = useState<'cancel' | 'edit' | null>(null);
  const used = m.visits.filter((v) => v.completedAt).length;
  const active = m.status !== 'canceled';
  const fmtDate = (d: string | null) => (d ? f.date(d.length === 10 ? `${d}T17:00:00Z` : d, 'medium') : '—');

  return (
    <>
      <PageHeader
        back={back}
        eyebrow={t(`membership.${m.plan}`)}
        title={m.customerName}
        meta={
          <>
            <StatusPill kind="membership" status={m.status} />
            {m.benefitsActive ? (
              <Badge tone="success" icon={ShieldCheck}>
                {t('memberships.benefitsOn')}
              </Badge>
            ) : (
              <Badge tone="neutral">{t('memberships.benefitsOff')}</Badge>
            )}
            {m.cancelAtPeriodEnd ? <Badge tone="warning">{t('memberships.endsAt', { date: fmtDate(m.currentPeriodEnd) })}</Badge> : null}
          </>
        }
        actions={
          <>
            <LinkButton to={`/customers/${m.customerId}`} variant="ghost">
              {t('requests.openCustomer')}
            </LinkButton>
            {canManage && m.plan === 'glacier' && active ? (
              <Button variant="outline" iconLeft={<Pencil aria-hidden />} onClick={() => setDialog('edit')}>
                {t('common.edit')}
              </Button>
            ) : null}
            {canTerms && active && !m.cancelAtPeriodEnd ? (
              <Button variant="outline" iconLeft={<XCircle aria-hidden />} onClick={() => setDialog('cancel')}>
                {t('memberships.cancel')}
              </Button>
            ) : null}
          </>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[420px_minmax(0,1fr)]">
        <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-6">
          <MembershipCard
            plan={m.plan}
            status={m.status}
            memberName={m.customerName}
            propertyName={m.property ? m.property.line1 : undefined}
            memberSince={m.startedAt ?? undefined}
            nextVisit={m.nextMaintenanceDue ? `${m.nextMaintenanceDue}T17:00:00Z` : undefined}
            priceCents={m.priceCents}
            interval={m.billingInterval === 'quarter' || m.billingInterval === 'year' ? m.billingInterval : 'month'}
            visits={{ used, total: m.visitsPerYear }}
            showPerks
          />
          {m.paymentMethod ? (
            <Card padding="md" className="flex items-center gap-3">
              <span className="grid h-9 w-12 place-items-center rounded-md border border-border bg-surface-2 text-subtle">
                <CreditCard aria-hidden className="size-5" />
              </span>
              <div>
                <div className="text-caption text-subtle">{t('memberships.payWith')}</div>
                <div className="font-semibold capitalize">
                  {m.paymentMethod.brand ?? m.paymentMethod.type} •••• {m.paymentMethod.last4}
                </div>
              </div>
            </Card>
          ) : null}
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-6">
          <Card padding="lg">
            <CardHeader title={t('memberships.details')} />
            <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
              <Detail label={t('memberships.price')} value={`${f.money(m.priceCents)} / ${intervalLabel(m.billingInterval)}`} />
              <Detail label={t('memberships.visitsPerYear')} value={String(m.visitsPerYear)} />
              <Detail label={t('memberships.since')} value={m.startedAt ? fmtDate(m.startedAt) : t('status.membership.pending')} />
              {m.firstChargeAt ? <Detail label={t('memberships.firstCharge')} value={fmtDate(m.firstChargeAt)} /> : null}
              <Detail label={t('memberships.periodEnd')} value={fmtDate(m.currentPeriodEnd)} />
              <Detail label={t('memberships.lastVisit')} value={fmtDate(m.lastMaintenanceAt)} />
              {m.pastDueSince ? <Detail label={t('memberships.pastDueSince')} value={fmtDate(m.pastDueSince)} tone="danger" /> : null}
              {m.canceledAt ? <Detail label={t('status.membership.canceled')} value={fmtDate(m.canceledAt)} /> : null}
              {m.cancelReason ? <Detail label={t('common.reason')} value={m.cancelReason} /> : null}
              {m.termsAcceptedAt ? <Detail label={t('memberships.terms')} value={`${fmtDate(m.termsAcceptedAt)} · v${m.termsVersion ?? ''}`} /> : null}
            </dl>
            {m.agreementNotes ? (
              <div className="mt-5 rounded-md border border-border bg-surface-2/50 p-4">
                <div className="eyebrow mb-1.5 text-subtle">{t('memberships.agreementNotes')}</div>
                <p className="text-sm whitespace-pre-line">{m.agreementNotes}</p>
              </div>
            ) : null}
          </Card>
          <Card padding="none">
            <div className="p-5 pb-3">
              <CardHeader className="mb-0" title={t('memberships.visits')} description={t('memberships.visitsHint', { used, total: m.visitsPerYear })} />
            </div>
            {m.visits.length ? (
              <ul className="divide-y divide-border">
                {m.visits.map((v) => (
                  <li key={v.id} className="flex items-center gap-3 px-5 py-3.5">
                    {v.completedAt ? <CheckCircle2 aria-hidden className="size-5 text-success" /> : <CircleDashed aria-hidden className="size-5 text-subtle" />}
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold tabular-nums">{fmtDate(v.dueDate)}</div>
                      <div className="text-caption text-subtle">{v.completedAt ? t('memberships.doneOn', { date: fmtDate(v.completedAt) }) : t('memberships.dueOn')}</div>
                    </div>
                    {v.jobId ? (
                      <LinkButton to={`/jobs/${v.jobId}`} size="sm" variant="ghost">
                        {t('requests.viewJob')}
                      </LinkButton>
                    ) : active && !v.completedAt ? (
                      <LinkButton
                        to={`/jobs/new?customer=${m.customerId}&type=${m.plan === 'glacier' ? 'commercial_maintenance' : 'maintenance'}&membership=${m.id}${m.property ? `&property=${m.property.id}` : ''}`}
                        size="sm"
                        variant="secondary"
                        iconLeft={<CalendarPlus aria-hidden />}
                      >
                        {t('memberships.createJob')}
                      </LinkButton>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-5 pb-5 text-sm text-muted">{t('memberships.noVisits')}</p>
            )}
          </Card>
        </div>
      </div>
      {dialog === 'cancel' ? <CancelDialog m={m} onClose={() => setDialog(null)} /> : null}
      {dialog === 'edit' ? <EditGlacierDialog m={m} canTerms={canTerms} onClose={() => setDialog(null)} /> : null}
    </>
  );
}

function Detail({ label, value, tone }: { label: string; value: string; tone?: 'danger' }) {
  return (
    <div>
      <dt className="text-caption text-subtle">{label}</dt>
      <dd className={`font-semibold tabular-nums ${tone === 'danger' ? 'text-danger' : ''}`}>{value}</dd>
    </div>
  );
}

function CancelDialog({ m, onClose }: { m: TeamMembershipDto; onClose: () => void }) {
  const t = useAppT();
  const f = useFormatters();
  const toast = useToast();
  const { cancel } = useMembershipActions();
  // Without a paid period on file (Glacier agreements billed by invoice) the API cancels at once,
  // so the dialog only offers what will really happen.
  const hasPeriod = Boolean(m.currentPeriodEnd);
  const [mode, setMode] = useState<'period_end' | 'immediate'>(hasPeriod ? 'period_end' : 'immediate');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      open
      onClose={onClose}
      role="alertdialog"
      size="lg"
      title={t('memberships.cancelTitle', { plan: t(`membership.${m.plan}`), name: m.customerName })}
      description={hasPeriod ? undefined : t('memberships.cancelNoPeriod')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.back')}
          </Button>
          <Button
            variant="danger"
            loading={cancel.isPending}
            onClick={async () => {
              try {
                await cancel.mutateAsync({ id: m.id, input: { mode, ...(reason.trim() ? { reason: reason.trim() } : {}) } });
                toast.success(t('memberships.canceled'));
                onClose();
              } catch (err) {
                setError(errorMessage(err, t('common.errorRetry')));
              }
            }}
          >
            {t('memberships.cancel')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        {hasPeriod ? (
          <RadioCards
            legend={t('memberships.cancelWhen')}
            columns={1}
            value={mode}
            onChange={setMode}
            options={[
              {
                value: 'period_end',
                title: t('memberships.cancelPeriodEnd'),
                description: t('memberships.cancelPeriodEndBody', { date: f.date(m.currentPeriodEnd!, 'medium') }),
              },
              { value: 'immediate', title: t('memberships.cancelNow'), description: t('memberships.cancelNowBody') },
            ]}
          />
        ) : null}
        <Textarea label={t('common.reason')} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} optional />
        {error ? (
          <p role="alert" className="rounded-md border border-danger/25 bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

/**
 * Edits a Glacier agreement. The price and the billing interval are sent only when the signed-in
 * person may change the terms (owner): the API answers 403 to anyone else, so a dispatcher sees
 * them read-only and saves visits and notes alone.
 */
function EditGlacierDialog({ m, canTerms, onClose }: { m: TeamMembershipDto; canTerms: boolean; onClose: () => void }) {
  const t = useAppT();
  const f = useFormatters();
  const toast = useToast();
  const intervalLabel = useIntervalLabel();
  const { update } = useMembershipActions();
  const [price, setPrice] = useState(centsToInput(m.priceCents));
  const [billing, setBilling] = useState<GlacierBillingInterval>((m.billingInterval as GlacierBillingInterval) ?? 'quarter');
  const [visits, setVisits] = useState(String(m.visitsPerYear));
  const [notes, setNotes] = useState(m.agreementNotes ?? '');
  const [error, setError] = useState<string | null>(null);
  const cents = canTerms ? parseCentsInput(price) : m.priceCents;
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={t('memberships.editAgreement')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            loading={update.isPending}
            disabled={cents == null}
            onClick={async () => {
              if (cents == null) return;
              try {
                await update.mutateAsync({
                  id: m.id,
                  input: {
                    ...(canTerms ? { priceCents: cents, billingInterval: billing } : {}),
                    visitsPerYear: Number(visits),
                    agreementNotes: notes.trim() || null,
                  },
                });
                toast.success(t('common.saved'));
                onClose();
              } catch (err) {
                setError(errorMessage(err, t('common.errorRetry')));
              }
            }}
          >
            {t('common.saveChanges')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        {canTerms ? (
          <div className="grid gap-4 sm:grid-cols-3">
            <Input label={t('memberships.price')} inputMode="decimal" leading="$" value={price} onChange={(e) => setPrice(e.target.value)} />
            <Select
              label={t('memberships.interval')}
              value={billing}
              onChange={(e) => setBilling(e.target.value as GlacierBillingInterval)}
              options={GLACIER_BILLING_INTERVALS.map((i) => ({ value: i, label: intervalLabel(i) }))}
            />
            <Select
              label={t('memberships.visitsPerYear')}
              value={visits}
              onChange={(e) => setVisits(e.target.value)}
              options={VISITS_PER_YEAR_OPTIONS.map((v) => ({ value: String(v), label: String(v) }))}
            />
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <Select
              label={t('memberships.visitsPerYear')}
              value={visits}
              onChange={(e) => setVisits(e.target.value)}
              options={VISITS_PER_YEAR_OPTIONS.map((v) => ({ value: String(v), label: String(v) }))}
            />
            <div className="text-sm">
              <div className="text-caption text-subtle">{t('memberships.price')}</div>
              <div className="font-semibold">
                {f.money(m.priceCents)} / {intervalLabel(m.billingInterval)}
              </div>
              <p className="mt-1 text-caption text-muted">{t('memberships.termsOwnerOnly')}</p>
            </div>
          </div>
        )}
        <Textarea label={t('memberships.agreementNotes')} value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} autoGrow />
        {error ? (
          <p role="alert" className="rounded-md border border-danger/25 bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
