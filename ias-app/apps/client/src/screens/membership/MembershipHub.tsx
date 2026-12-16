import { Link, Navigate } from 'react-router';
import { useBusiness } from '../../api/business';
import { ArrowRight, Building2 } from 'lucide-react';
import { Card, MembershipCard, Skeleton, buttonClasses, useFormatters } from '@ias/ui';
import { useMemberships } from '../../api/memberships';
import { usePortalMe } from '../../api/portal';
import { CountUp } from '../../components/motion/AnimatedMoney';
import { FadeUp } from '../../components/motion/Reveal';
import { Page, Section } from '../../components/Page';
import { LoadError } from '../../components/QueryState';
import { COMPANY, DEEP_FREEZE_EXTRA_SYSTEM_MONTHLY_CENTS, telHref } from '../../lib/config';
import { useAppT } from '../../i18n';
import { DeepFreezeBenefits } from './Benefits';

/** /membership: your membership if you have one, otherwise the invitation to join. */
export function MembershipHubScreen() {
  const business = useBusiness();
  const t = useAppT();
  const f = useFormatters();
  const memberships = useMemberships();
  const me = usePortalMe();

  if (memberships.isPending) {
    return (
      <Page title={t('mem.title')} width="medium">
        <Skeleton className="aspect-[1.586] w-full max-w-[420px] rounded-[22px]" />
      </Page>
    );
  }
  if (memberships.isError) {
    return (
      <Page title={t('mem.title')}>
        <LoadError error={memberships.error} onRetry={() => void memberships.refetch()} />
      </Page>
    );
  }
  const current = memberships.data.find((m) => m.status !== 'canceled');
  if (current) return <Navigate to={`/memberships/${current.id}`} replace />;
  const hadOne = memberships.data.length > 0;
  const commercial = me.data?.customer.type === 'commercial';

  return (
    <Page title={t('mem.title')} width="medium">
      <div className="grid gap-8 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)] lg:items-start">
        {/* A preview of the card: no status pill, they aren't a member yet. */}
        <FadeUp className="aura-ice flex flex-col gap-4 [&_span.backdrop-blur]:invisible">
          <MembershipCard
            plan="deep_freeze"
            status="pending"
            memberName={me.data?.customer.displayName ?? me.data?.user.name ?? ''}
            priceCents={business.deepFreezeMonthlyCents}
          />
          {hadOne
            ? memberships.data.map((m) => (
                <Link key={m.id} to={`/memberships/${m.id}`} className="text-sm font-semibold text-primary hover:underline">
                  {t('mem.canceledOn', { date: f.date(m.canceledAt ?? m.createdAt, 'medium') })} →
                </Link>
              ))
            : null}
        </FadeUp>
        <FadeUp delay={0.08} className="flex flex-col gap-6">
          <div>
            <div className="eyebrow mb-2 text-accent">{t('mem.join.eyebrow')}</div>
            <h2 className="font-display text-[2rem] leading-tight font-normal text-fg">{t('mem.join.title')}</h2>
            <p className="mt-2 text-[1.0625rem] leading-relaxed text-muted">{t('mem.join.subtitle')}</p>
          </div>
          <div className="flex items-end gap-2">
            <CountUp
              value={business.deepFreezeMonthlyCents}
              format={(cents) => f.money(cents).replace(/\.00$/, '')}
              className="font-display text-[3rem] leading-none font-light text-fg tabular-nums"
            />
            <span className="pb-1.5 text-muted">{t('mem.perMonth')}</span>
          </div>
          <Link to="/membership/join" className={buttonClasses({ size: 'lg', className: 'self-start' })}>
            {hadOne ? t('mem.rejoin') : t('mem.join.cta')}
            <ArrowRight aria-hidden />
          </Link>
          <Section title={t('mem.benefits')} id="benefits">
            <DeepFreezeBenefits />
          </Section>
          <p className="text-caption leading-relaxed text-subtle">
            {t('mem.extraSystem', { price: f.money(DEEP_FREEZE_EXTRA_SYSTEM_MONTHLY_CENTS).replace(/\.00$/, '') })} {t('mem.fine')}
          </p>
          {commercial ? (
            <Card variant="outline" className="flex items-start gap-3">
              <Building2 aria-hidden className="mt-0.5 size-5 shrink-0 text-warning" />
              <p className="text-sm text-muted">
                {t('mem.commercial')}{' '}
                <a href={telHref()} className="font-semibold text-primary tabular-nums hover:underline">
                  {f.phone(COMPANY.phone)}
                </a>
              </p>
            </Card>
          ) : null}
        </FadeUp>
      </div>
    </Page>
  );
}
