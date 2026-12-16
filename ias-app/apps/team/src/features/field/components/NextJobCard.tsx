import { Link, useNavigate } from 'react-router';
import { ArrowRight, ChevronRight, Phone, Play, Truck } from 'lucide-react';
import type { JobSummaryDto, MembershipPlan } from '@ias/shared';
import { AddressLink, Button, PhoneLink, cn, useFormatters, useToast } from '@ias/ui';
import { AnimatedStatusPill } from '../../../components/AnimatedStatusPill';
import { errorMessage } from '../../../lib/errors';
import { haptic } from '../../../lib/haptics';
import { useJobAction } from '../api';
import { useFieldT } from '../i18n';
import { JobBadges } from './JobCard';

/** The job to focus on now, with the one action that moves it forward. */
export function NextJobCard({
  job,
  member,
  today = true,
}: {
  job: JobSummaryDto;
  member?: MembershipPlan | null;
  today?: boolean;
}) {
  const t = useFieldT();
  const f = useFormatters();
  const toast = useToast();
  const navigate = useNavigate();
  const action = useJobAction(job.id);
  const live = job.status === 'in_progress' || job.status === 'en_route';

  // Another day: nothing to report yet, just open the job.
  const quickAction = today || job.status !== 'scheduled';
  const onPrimary = () => {
    haptic('tap');
    if (!quickAction) {
      navigate(`/field/jobs/${job.id}`);
    } else if (job.status === 'scheduled') {
      action.mutate(
        { action: 'en_route' },
        {
          onSuccess: () => {
            haptic('success');
            toast.success(
              t('field.action.enRouteDone'),
              t('field.action.enRouteDoneHint', { name: job.customer.displayName }),
            );
          },
          onError: (e) => {
            haptic('warning');
            toast.error(t('field.action.failed'), errorMessage(e, t('field.error.generic')));
          },
        },
      );
    } else if (job.status === 'en_route') {
      action.mutate(
        { action: 'start' },
        {
          onSuccess: () => {
            haptic('success');
            navigate(`/field/jobs/${job.id}`);
          },
          onError: (e) => {
            haptic('warning');
            toast.error(t('field.action.failed'), errorMessage(e, t('field.error.generic')));
          },
        },
      );
    } else {
      navigate(`/field/jobs/${job.id}`);
    }
  };

  const primary = !quickAction
    ? { label: t('field.action.openJob'), icon: <ArrowRight aria-hidden /> }
    : job.status === 'scheduled'
      ? { label: t('field.action.en_route'), icon: <Truck aria-hidden /> }
      : job.status === 'en_route'
        ? { label: t('field.action.arrivedStart'), icon: <Play aria-hidden /> }
        : { label: t('field.action.openJob'), icon: <ArrowRight aria-hidden /> };

  return (
    <section
      aria-labelledby={`next-${job.id}`}
      className={cn(
        'relative overflow-hidden rounded-2xl border bg-surface-1 shadow-card',
        live ? 'border-accent/40 shadow-[0_0_0_1px_rgb(251_146_60/0.15),0_24px_60px_-28px_rgb(251_146_60/0.55)]' : 'border-primary/30 shadow-[0_24px_60px_-30px_rgb(14_165_233/0.5)]',
      )}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(120%_80%_at_100%_0%,rgb(125_211_252/0.16),transparent_60%),radial-gradient(90%_70%_at_0%_100%,rgb(251_146_60/0.12),transparent_60%)]"
      />
      <div
        aria-hidden
        className={cn(
          'pointer-events-none absolute -top-24 -right-24 size-56 rounded-full blur-3xl',
          live ? 'bg-accent/20' : 'bg-primary/16',
        )}
      />
      <div className="relative flex flex-col gap-4 p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3">
          <span className="eyebrow flex items-center gap-2 text-accent">
            <span
              className={cn('size-2 rounded-full bg-accent', live && 'animate-pulse-dot')}
              aria-hidden
            />
            {live ? t('field.next.now') : today ? t('field.next.upNext') : t('field.next.first')}
          </span>
          <AnimatedStatusPill kind="job" status={job.status} />
        </div>

        <div className="flex flex-col gap-1">
          {/* Time, name and summary are one link: anywhere on the header opens the job, not just the name. */}
          <Link
            to={`/field/jobs/${job.id}`}
            className="group/name -mx-2 -my-1 flex flex-col gap-1 rounded-lg px-2 py-1 transition-colors hover:bg-fg/4"
          >
            {job.window ? (
              <p className="font-display text-[1.75rem] leading-tight font-normal tracking-tight tabular-nums sm:text-[2rem]">
                {f.timeRange(job.window.start, job.window.end)}
              </p>
            ) : null}
            <h2
              id={`next-${job.id}`}
              className="inline-flex min-h-11 items-center gap-1 font-sans text-xl leading-snug font-bold tracking-normal text-fg group-hover/name:text-primary"
            >
              {job.customer.displayName}
              <ChevronRight
                aria-hidden
                className="size-5 shrink-0 text-subtle transition-transform group-hover/name:translate-x-0.5"
              />
            </h2>
            <p className="text-[0.9375rem] text-muted">
              <span className="font-semibold text-fg/90">{t(`field.type.${job.type}`)}</span>
              <span aria-hidden> · </span>
              {job.summary}
            </p>
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <JobBadges job={job} member={member} size="md" />
            <span className="text-caption text-subtle">{job.displayNumber}</span>
          </div>
        </div>

        <AddressLink address={job.property} multiline className="min-h-11 text-[0.9375rem]" />

        <Button
          size="lg"
          fullWidth
          onClick={onPrimary}
          loading={action.isPending}
          iconLeft={primary.icon}
          className="press-tilt h-14 text-[1.0625rem]"
        >
          {primary.label}
        </Button>
        <div className="grid grid-cols-2 gap-2.5">
          <AddressLink
            address={job.property}
            directions
            variant="button"
            buttonVariant="secondary"
            className="press-tilt h-12"
          >
            {t('field.action.directions')}
          </AddressLink>
          {job.customer.phone ? (
            <PhoneLink
              phone={job.customer.phone}
              variant="button"
              buttonVariant="outline"
              className="press-tilt h-12"
            >
              {t('field.action.call')}
            </PhoneLink>
          ) : (
            <Button variant="outline" disabled iconLeft={<Phone aria-hidden />} className="h-12">
              {t('field.action.call')}
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
