import { Link, useParams } from 'react-router';
import { CalendarPlus, Clock, MapPin, Phone, Radio, UserRound } from 'lucide-react';
import type { PortalVisitDetailDto } from '@ias/shared';
import { AddressLink, Avatar, Badge, Card, Skeleton, StatusPill, Timeline, buttonClasses, cn, useFormatters, useT, type TimelineItem } from '@ias/ui';
import { useVisit } from '../../api/visits';
import { FindingCard } from '../../components/Findings';
import { Page, Section } from '../../components/Page';
import { PhotoGrid } from '../../components/Photos';
import { LoadError } from '../../components/QueryState';
import { FadeUp, Rise, Stagger } from '../../components/motion/Reveal';
import { VisitProgress, technicianLine } from '../../components/VisitCard';
import { COMPANY, telHref } from '../../lib/config';
import { isLiveStatus, requestKindForJob } from '../../lib/visits';
import { useAppT } from '../../i18n';

export function VisitDetailScreen() {
  const { id } = useParams();
  const t = useAppT();
  const query = useVisit(id);

  if (query.isPending) {
    return (
      <Page backTo="/visits" backLabel={t('visit.backToVisits')} title={<Skeleton className="h-9 w-64" />} documentTitle={t('visit.titleGeneric')}>
        <Skeleton className="h-72 w-full rounded-xl" />
      </Page>
    );
  }
  if (query.isError) {
    return (
      <Page backTo="/visits" backLabel={t('visit.backToVisits')} title={t('visit.titleGeneric')}>
        <LoadError error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} missingTitle={t('visit.notFound')} />
      </Page>
    );
  }
  return <VisitDetail visit={query.data} />;
}

function VisitDetail({ visit }: { visit: PortalVisitDetailDto }) {
  const t = useAppT();
  const ui = useT();
  const f = useFormatters();
  const live = isLiveStatus(visit.status);
  const finished = visit.status === 'completed' || visit.status === 'canceled';

  const timeline: TimelineItem[] = [...visit.timeline]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .map((event, index) => ({ id: `${event.type}-${index}`, type: event.type, time: event.at }));
  const photos = visit.photos.map((p) => ({ id: p.id, path: p.url, caption: p.caption, createdAt: p.createdAt }));
  const generalFindings = visit.findings.filter((x) => !x.equipment);
  const unitFindings = visit.findings.filter((x) => x.equipment);

  return (
    <Page
      backTo="/visits"
      backLabel={t('visit.backToVisits')}
      eyebrow={visit.displayNumber}
      title={visit.summary || t(`jobType.${visit.type}`)}
      meta={
        <span className="flex items-center gap-2">
          <StatusPill kind="job" status={visit.status} />
          {visit.emergency ? <Badge tone="danger">{t('visits.emergencyBadge')}</Badge> : null}
        </span>
      }
      subtitle={t(`jobType.${visit.type}`)}
      width="wide"
    >
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)] lg:items-start">
        <Stagger stagger={0.08} className="flex min-w-0 flex-col gap-8">
          {!finished ? (
            <Rise className={live ? 'aura-sunset' : 'aura-ice'}>
            <Card variant="glass" padding="lg" className={cn('surface-lift overflow-hidden', live && 'shadow-[0_0_0_1px_rgb(251_146_60/0.3),0_24px_60px_-28px_rgb(251_146_60/0.5)]')}>
              {live ? <span aria-hidden className="pointer-events-none absolute -top-24 -right-24 size-72 rounded-full bg-highlight/14 blur-3xl" /> : null}
              <div className="relative flex flex-col gap-5">
                {live ? (
                  <div className="flex items-center justify-between gap-3">
                    <Badge tone="accent" dot="pulse" icon={Radio}>
                      {t('visit.live')}
                    </Badge>
                    <span className="text-caption text-subtle">{t('visit.refreshing')}</span>
                  </div>
                ) : null}
                <div className="flex items-center gap-3.5">
                  <Avatar name={visit.technicians[0]?.firstName ?? '?'} size="lg" status={live ? 'online' : undefined} decorative />
                  <div className="min-w-0 flex-1">
                    <p className={live ? 'font-display text-[1.375rem] leading-tight text-accent' : 'font-display text-[1.375rem] leading-tight text-fg'}>
                      {technicianLine(visit, t)}
                    </p>
                    <p className="mt-0.5 text-sm text-muted">
                      {visit.window ? f.window(visit.window.start, visit.window.end) : t('visits.noWindow')}
                    </p>
                  </div>
                </div>
                <VisitProgress status={visit.status} />
              </div>
            </Card>
            </Rise>
          ) : null}

          {visit.workSummary ? (
            <Rise>
            <Section title={t('visit.workSummary')} id="summary">
              <Card className="surface-lift">
                <p className="text-[0.9375rem] leading-relaxed whitespace-pre-line text-fg">{visit.workSummary}</p>
              </Card>
            </Section>
            </Rise>
          ) : null}

          {visit.status === 'completed' ? (
            <Rise>
            <Section title={t('visit.findings')} id="findings">
              {visit.findings.length ? (
                <div className="flex flex-col gap-4">
                  {unitFindings.map((finding) => (
                    <FindingCard
                      key={finding.id}
                      finding={finding}
                      title={finding.equipment!.name ?? ui(`equipment.type.${finding.equipment!.type}`)}
                    />
                  ))}
                  {generalFindings.map((finding) => (
                    <FindingCard key={finding.id} finding={finding} />
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted">{t('visit.findings.empty')}</p>
              )}
            </Section>
            </Rise>
          ) : null}

          {photos.length ? (
            <Rise>
            <Section title={t('visit.photos')} description={photos.length === 1 ? t('visit.photoOne') : t('visit.photosCount', { count: photos.length })} id="photos">
              <PhotoGrid photos={photos} />
            </Section>
            </Rise>
          ) : null}

          <Rise>
          <Section title={t('visit.timeline')} id="timeline">
            {timeline.length ? (
              <Card className="surface-lift">
                <Timeline items={timeline} />
              </Card>
            ) : (
              <p className="text-sm text-muted">{t('visit.timeline.empty')}</p>
            )}
          </Section>
          </Rise>
        </Stagger>

        <FadeUp as="div" delay={0.15} className="flex flex-col gap-4 lg:sticky lg:top-24">
          <Card className="surface-lift">
            <dl className="flex flex-col gap-4">
              <div className="flex gap-3">
                <Clock aria-hidden className="mt-0.5 size-5 shrink-0 text-primary" />
                <div className="min-w-0">
                  <dt className="text-[0.6875rem] font-semibold tracking-wide text-subtle uppercase">{t('visit.when')}</dt>
                  <dd className="mt-0.5 font-semibold text-fg">
                    {visit.completedAt
                      ? t('visits.completedOn', { date: f.dateTime(visit.completedAt) })
                      : visit.canceledAt
                        ? t('visits.canceledOn', { date: f.date(visit.canceledAt, 'medium') })
                        : visit.window
                          ? f.window(visit.window.start, visit.window.end)
                          : t('visits.noWindow')}
                  </dd>
                </div>
              </div>
              <div className="flex gap-3">
                <MapPin aria-hidden className="mt-0.5 size-5 shrink-0 text-primary" />
                <div className="min-w-0">
                  <dt className="text-[0.6875rem] font-semibold tracking-wide text-subtle uppercase">{t('visit.where')}</dt>
                  <dd className="mt-0.5">
                    <AddressLink address={visit.property} multiline showIcon={false} />
                  </dd>
                </div>
              </div>
              {visit.technicians.length ? (
                <div className="flex gap-3">
                  <UserRound aria-hidden className="mt-0.5 size-5 shrink-0 text-primary" />
                  <div className="min-w-0">
                    <dt className="text-[0.6875rem] font-semibold tracking-wide text-subtle uppercase">{t('visit.who')}</dt>
                    <dd className="mt-0.5 font-semibold text-fg">{visit.technicians.map((x) => x.firstName).join(', ')}</dd>
                  </div>
                </div>
              ) : null}
            </dl>
          </Card>
          <Card variant="outline">
            <p className="text-sm text-muted">{t('visit.questions')}</p>
            <a href={telHref()} className={buttonClasses({ variant: 'secondary', fullWidth: true, className: 'mt-3 tabular-nums' })}>
              <Phone aria-hidden />
              {f.phone(COMPANY.phone)}
            </a>
          </Card>
          {finished ? (
            <Link
              to={`/request?kind=${requestKindForJob(visit.type)}`}
              className={buttonClasses({ variant: 'outline', fullWidth: true })}
            >
              <CalendarPlus aria-hidden />
              {t('visit.bookAgain')}
            </Link>
          ) : null}
        </FadeUp>
      </div>
    </Page>
  );
}

