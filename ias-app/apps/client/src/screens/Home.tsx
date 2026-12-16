import type { ReactNode } from 'react';
import { useBusiness } from '../api/business';
import { Link } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CalendarPlus,
  Check,
  ClipboardSignature,
  CreditCard,
  House,
  Inbox,
  Receipt,
  Snowflake,
} from 'lucide-react';
import type { MembershipDto } from '@ias/shared';
import { Card, MembershipCard, Skeleton, buttonClasses, cn, useFormatters, useNow, type TileTone } from '@ias/ui';
import { useEstimates } from '../api/estimates';
import { useInvoices } from '../api/billing';
import { useMemberships } from '../api/memberships';
import { useHome, usePortalMe, useProperties } from '../api/portal';
import { useVisit } from '../api/visits';
import { EmergencyCallButton } from '../components/Emergency';
import { IconTile } from '../components/IconTile';
import { Rise, Stagger } from '../components/motion/Reveal';
import { CardSkeletons, LoadError } from '../components/QueryState';
import { Section } from '../components/Page';
import { VisitCard } from '../components/VisitCard';
import { BuildingModel } from '../model3d/BuildingModel';
import { billState, estimateAwaitsDecision, isPayable, percentFromBps, sortBills, totalOwedCents } from '../lib/billing';
import { membershipChargeDate, membershipMissingPayment, membershipVisitStats } from '../lib/membership';
import { usePageTitle } from '../lib/title';
import { dayPart, firstName, isLiveStatus, relativeDay } from '../lib/visits';
import { useAppT } from '../i18n';

export function HomeScreen() {
  const t = useAppT();
  usePageTitle(t('nav.home'));
  const f = useFormatters();
  const now = useNow();
  const me = usePortalMe();
  const home = useHome();
  const data = home.data;
  const nextVisit = useVisit(data?.nextVisit?.jobId);
  const estimates = useEstimates({ status: 'sent,viewed' });
  const invoices = useInvoices();
  const memberships = useMemberships();
  const properties = useProperties();
  const place = properties.data?.[0];

  const name = firstName(me.data?.user.name);
  const commercial = me.data?.customer.type === 'commercial';
  const waitingEstimates = estimates.items.filter((e) => estimateAwaitsDecision(e, now));
  const unpaid = sortBills(invoices.items.filter(isPayable));
  const owed = totalOwedCents(unpaid);
  const membership = pickMembership(memberships.data);
  const pastDue = membership && (membership.status === 'past_due' || membership.status === 'paused');
  // An active membership with nothing to charge: the next charge would fail, so say it before it does.
  const missingPayment = membership ? membershipMissingPayment(membership) : false;
  const chargeDate = membership ? membershipChargeDate(membership) : null;

  const live = nextVisit.data ? isLiveStatus(nextVisit.data.status) : false;
  const actionCount = (unpaid.length > 0 ? 1 : 0) + (waitingEstimates.length > 0 ? 1 : 0) + (pastDue ? 1 : 0) + (missingPayment ? 1 : 0);
  const needsAction = actionCount > 0;
  // The summary already says whether anything is pending: hold the space while the details load.
  const expectedActions = data
    ? (data.unpaidInvoices.count > 0 ? 1 : 0) +
      (data.openEstimatesCount > 0 ? 1 : 0) +
      (data.membership && (data.membership.status === 'past_due' || data.membership.status === 'paused') ? 1 : 0)
    : 0;
  const actionsLoading = expectedActions > 0 && !needsAction && (invoices.isPending || estimates.isPending || memberships.isPending);
  const window = nextVisit.data?.window ?? null;
  // "today, 1–3 PM" and "tomorrow, 8–10 AM" instead of repeating the date in the eyebrow.
  const windowDay = window ? relativeDay(window.start, now) : null;
  const summary = live
    ? t('home.summary.live')
    : needsAction
      ? actionCount === 1
        ? t('home.summary.actionOne')
        : t('home.summary.action')
      : window
        ? windowDay
          ? t(`home.summary.${windowDay}`, { time: f.timeRange(window.start, window.end) })
          : t('home.summary.next', { date: f.date(window.start, 'day') })
        : t('home.summary.calm');

  if (home.isError && !data) {
    return <LoadError error={home.error} onRetry={() => void home.refetch()} retrying={home.isFetching} />;
  }

  return (
    <Stagger stagger={0.07} className="mx-auto flex w-full max-w-6xl flex-col gap-7">
      {/* Greeting */}
      <Rise as="header" className="flex flex-col gap-1.5">
        <div className="eyebrow flex items-center gap-2.5 text-accent">
          <span aria-hidden className="h-px w-8 bg-[linear-gradient(90deg,var(--ias-primary),transparent)]" />
          {f.date(now, 'day')}
        </div>
        <h1 className="font-display text-[2rem] leading-tight font-normal text-fg sm:text-[2.5rem]">
          {name ? t(`home.greeting.${dayPart(now)}`, { name }) : t('home.greeting.noName')}
        </h1>
        {data ? <p className="text-[1.0625rem] text-muted">{summary}</p> : <Skeleton className="h-6 w-56" />}
      </Rise>

      <div className="grid gap-7 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:items-start">
        <div className="flex min-w-0 flex-col gap-7">
          {/* Needs attention */}
          {actionsLoading ? (
            <Section title={t('home.alerts')} id="alerts">
              <CardSkeletons count={expectedActions} itemClassName="h-[4.75rem]" />
            </Section>
          ) : needsAction ? (
            <Rise>
              <Section title={t('home.alerts')} id="alerts">
                <Stagger as="ul" stagger={0.08} delay={0.1} className="flex flex-col gap-2.5">
                  {pastDue && membership ? (
                    <Alert
                      tone="rose"
                      icon={<AlertTriangle aria-hidden />}
                      title={t('home.alert.membership.title')}
                      body={t('home.alert.membership.body')}
                      to={`/memberships/${membership.id}`}
                      action={t('home.alert.membership.action')}
                    />
                  ) : null}
                  {missingPayment && membership ? (
                    <Alert
                      tone="ice"
                      icon={<CreditCard aria-hidden />}
                      title={t('home.alert.membershipPayment.title')}
                      body={
                        chargeDate
                          ? t('home.alert.membershipPayment.body', { date: f.date(chargeDate, 'medium') })
                          : t('home.alert.membershipPayment.bodyNoDate')
                      }
                      to={`/memberships/${membership.id}`}
                      action={t('home.alert.membershipPayment.action')}
                    />
                  ) : null}
                  {unpaid.length ? (
                    <Alert
                      tone="sunset"
                      icon={<Receipt aria-hidden />}
                      title={unpaid.length === 1 ? t('home.alert.bill.one') : t('home.alert.bill.many', { count: unpaid.length })}
                      body={
                        unpaid.some((b) => billState(b) === 'overdue')
                          ? t('home.alert.bill.overdue', { amount: f.money(owed) })
                          : t('home.alert.bill.body', { amount: f.money(owed) })
                      }
                      to={unpaid.length === 1 ? `/invoices/${unpaid[0]!.id}/pay` : '/billing?tab=bills'}
                      action={unpaid.length === 1 ? t('home.alert.bill.action') : t('home.alert.bills.action')}
                      primary
                    />
                  ) : null}
                  {waitingEstimates.length ? (
                    <Alert
                      tone="violet"
                      icon={<ClipboardSignature aria-hidden />}
                      title={
                        waitingEstimates.length === 1
                          ? t('home.alert.estimate.title')
                          : t('home.alert.estimate.many', { count: waitingEstimates.length })
                      }
                      body={waitingEstimates.length === 1 ? `${waitingEstimates[0]!.numberLabel} · ${waitingEstimates[0]!.title}` : undefined}
                      to={waitingEstimates.length === 1 ? `/estimates/${waitingEstimates[0]!.id}` : '/billing?tab=estimates'}
                      action={t('home.alert.estimate.action')}
                    />
                  ) : null}
                </Stagger>
              </Section>
            </Rise>
          ) : null}

          {/* Next visit */}
          <Rise className={nextVisit.data && !live ? 'aura-ice' : undefined}>
            <Section
              title={t('home.nextVisit')}
              id="next-visit"
              action={
                <Link to="/visits" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary hover:underline">
                  {t('common.viewAll')}
                </Link>
              }
            >
              {home.isPending || (data?.nextVisit && nextVisit.isPending) ? (
                <Skeleton className="h-[19.5rem] w-full rounded-xl" />
              ) : nextVisit.data ? (
                <VisitCard visit={nextVisit.data} emphasis />
              ) : (
                <Card variant="glass" padding="lg" className="surface-lift overflow-hidden">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                    <IconTile tone="ice" size="lg">
                      <CalendarPlus aria-hidden />
                    </IconTile>
                    <div className="min-w-0 flex-1">
                      <h3 className="font-display text-[1.375rem] font-normal text-fg">{t('home.noVisit.title')}</h3>
                      <p className="mt-1 text-sm leading-relaxed text-muted">
                        {data && data.openRequestsCount > 0 ? t('home.noVisit.requestOpen') : t('home.noVisit.body')}
                      </p>
                    </div>
                  </div>
                </Card>
              )}
            </Section>
          </Rise>

          {/* Quick actions */}
          <Rise className="grid gap-3 sm:grid-cols-2">
            <Link to="/request" className={buttonClasses({ size: 'lg', fullWidth: true, className: 'min-h-14' })}>
              <CalendarPlus aria-hidden />
              {t('home.requestVisit')}
            </Link>
            <EmergencyCallButton className="press-tilt" />
          </Rise>

          {/* The first place, drawn in 3D with its units */}
          {properties.isPending ? (
            <div className="flex flex-col gap-2" aria-busy="true">
              <Skeleton className="h-7 w-40" />
              <Skeleton className="h-[340px] w-full rounded-[18px]" />
            </div>
          ) : place ? (
            <Rise>
              <BuildingModel property={place} title={commercial ? t('model3d.titleCommercial') : t('model3d.title')} />
            </Rise>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-7">
          {/* Membership */}
          {!commercial || membership ? (
            <Rise className={membership ? 'aura-ice' : undefined}>
              {memberships.isPending ? (
                <Skeleton className="aspect-[1.586] w-full max-w-[420px] rounded-[22px]" />
              ) : membership ? (
                <Section title={t('home.membership')} id="membership">
                  <MembershipCard
                    plan={membership.plan}
                    status={membership.status}
                    memberName={me.data?.customer.displayName ?? me.data?.user.name ?? ''}
                    propertyName={membership.property?.label ?? undefined}
                    memberSince={membership.startedAt ?? membership.createdAt}
                    priceCents={membership.priceCents}
                    interval={membership.billingInterval === 'quarter' ? 'quarter' : 'month'}
                    nextVisit={membership.nextMaintenanceDue ?? undefined}
                    visits={membershipVisitStats(membership, now)}
                    footer={
                      <Link
                        to={`/memberships/${membership.id}`}
                        className={buttonClasses({ variant: 'outline', fullWidth: true })}
                      >
                        <Snowflake aria-hidden />
                        {membership.cancelAtPeriodEnd && membership.currentPeriodEnd
                          ? t('home.membership.ends', { date: f.date(membership.currentPeriodEnd, 'medium') })
                          : t('home.membership.manage')}
                      </Link>
                    }
                  />
                </Section>
              ) : (
                <JoinInvite />
              )}
            </Rise>
          ) : null}

          {/* Shortcuts */}
          <Rise>
            <Section title={t('home.shortcuts')} id="shortcuts">
              <Stagger stagger={0.06} delay={0.15} className="grid grid-cols-2 gap-3">
                <Shortcut
                  to="/my-home"
                  tone="mint"
                  icon={commercial ? <Building2 aria-hidden /> : <House aria-hidden />}
                  title={commercial ? t('home.shortcut.myBuildings') : t('home.shortcut.myHome')}
                  body={
                    data
                      ? data.propertiesCount === 1
                        ? t('home.shortcut.place')
                        : t('home.shortcut.places', { count: data.propertiesCount })
                      : undefined
                  }
                />
                <Shortcut
                  to="/billing"
                  tone="sunset"
                  icon={<Receipt aria-hidden />}
                  title={t('home.shortcut.billing')}
                  body={
                    data ? (
                      data.unpaidInvoices.totalCents > 0 ? (
                        t('home.shortcut.owed', { amount: f.money(data.unpaidInvoices.totalCents) })
                      ) : (
                        <span className="inline-flex items-center gap-1 text-success">
                          <Check aria-hidden className="size-3.5" strokeWidth={3} />
                          {t('home.shortcut.allPaid')}
                        </span>
                      )
                    ) : undefined
                  }
                />
                <Shortcut
                  to="/visits?tab=requests"
                  tone="indigo"
                  icon={<Inbox aria-hidden />}
                  title={t('home.shortcut.requests')}
                  body={
                    data
                      ? data.openRequestsCount > 0
                        ? t('home.shortcut.requestsOpen', { count: data.openRequestsCount })
                        : t('home.shortcut.requestsNone')
                      : undefined
                  }
                />
                <Shortcut
                  to="/payment-methods"
                  tone="violet"
                  icon={<CreditCard aria-hidden />}
                  title={t('home.shortcut.payment')}
                  body={t('home.shortcut.paymentBody')}
                />
              </Stagger>
            </Section>
          </Rise>
        </div>
      </div>
    </Stagger>
  );
}

/** The membership to feature: active or troubled first, never a canceled one. */
function pickMembership(items: MembershipDto[] | undefined): MembershipDto | null {
  if (!items?.length) return null;
  const order = { past_due: 0, paused: 1, active: 2, pending: 3, canceled: 9 } as const;
  const live = items.filter((m) => m.status !== 'canceled');
  return live.sort((a, b) => order[a.status] - order[b.status])[0] ?? null;
}

function Alert({
  tone,
  icon,
  title,
  body,
  to,
  action,
  primary,
}: {
  tone: TileTone;
  icon: ReactNode;
  title: string;
  body?: string;
  to: string;
  action: string;
  primary?: boolean;
}) {
  return (
    <Rise as="li">
      <Link
        to={to}
        className="press-tilt surface-lift group flex items-center gap-3.5 rounded-xl border border-border bg-surface-1 p-3.5 transition-colors hover:border-primary/40 sm:p-4"
      >
        <IconTile tone={tone}>{icon}</IconTile>
        <span className="min-w-0 flex-1">
          <span className="block text-[0.9375rem] leading-snug font-semibold text-fg">{title}</span>
          {body ? <span className="mt-0.5 block truncate text-sm text-muted tabular-nums">{body}</span> : null}
        </span>
        <span
          className={cn(
            buttonClasses({ size: 'sm', variant: primary ? 'primary' : 'secondary' }),
            'pointer-events-none shrink-0',
          )}
        >
          {action}
        </span>
      </Link>
    </Rise>
  );
}

function Shortcut({ to, tone, icon, title, body }: { to: string; tone: TileTone; icon: ReactNode; title: string; body?: ReactNode }) {
  return (
    <Rise className="flex min-w-0">
      <Link
        to={to}
        className="press-tilt surface-lift group flex min-h-32 w-full flex-col justify-between gap-3 rounded-xl border border-border bg-surface-1 p-4 transition-[border-color] duration-300 ease-out-expo hover:-translate-y-0.5 hover:border-primary/40"
      >
      <span className="flex items-start justify-between">
        <IconTile tone={tone} size="sm">
          {icon}
        </IconTile>
        <ArrowRight aria-hidden className="size-4 text-subtle transition-transform group-hover:translate-x-0.5" />
      </span>
      <span>
        <span className="block text-[0.9375rem] leading-snug font-bold text-fg">{title}</span>
        {body ? <span className="mt-0.5 block text-caption text-muted">{body}</span> : <Skeleton className="mt-1 h-3.5 w-20" />}
      </span>
      </Link>
    </Rise>
  );
}

function JoinInvite() {
  const business = useBusiness();
  const t = useAppT();
  const f = useFormatters();
  const price = f.money(business.deepFreezeMonthlyCents).replace(/\.00$/, '');
  const perkVars = { count: business.deepFreezeVisitsPerYear, pct: percentFromBps(business.memberRepairDiscountBps) };
  return (
    <Card variant="featured" padding="lg" className="surface-lift overflow-hidden">
      <span aria-hidden className="pointer-events-none absolute -top-24 -right-20 size-64 rounded-full bg-primary/16 blur-3xl" />
      <div className="relative flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="eyebrow mb-1.5 text-accent">{t('home.invite.eyebrow')}</div>
            <h2 className="font-display text-[1.5rem] leading-tight font-normal text-fg">{t('home.invite.title')}</h2>
          </div>
          <IconTile tone="ice">
            <Snowflake aria-hidden />
          </IconTile>
        </div>
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
          {(['home.invite.perk1', 'home.invite.perk2', 'home.invite.perk3', 'home.invite.perk4'] as const).map((key) => (
            <li key={key} className="flex items-center gap-2.5 text-sm text-fg">
              <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary/15 text-primary">
                <Check aria-hidden className="size-3" strokeWidth={3.2} />
              </span>
              {t(key, perkVars)}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <span className="font-display text-[1.75rem] font-light text-fg tabular-nums">
            {t('home.invite.price', { price })}
          </span>
          <Link to="/membership" className={buttonClasses({ variant: 'secondary' })}>
            {t('home.invite.cta')}
            <ArrowRight aria-hidden />
          </Link>
        </div>
      </div>
    </Card>
  );
}
