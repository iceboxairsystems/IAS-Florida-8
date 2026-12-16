import { useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Link } from 'react-router';
import {
  CircleCheckBig,
  FileSignature,
  FileText,
  Pause,
  Play,
  Receipt,
  Sparkles,
  Truck,
  TriangleAlert,
} from 'lucide-react';
import type { CompleteJobResultDto, JobDetailDto } from '@ias/shared';
import { Button, ConfirmDialog, Sheet, Textarea, createTranslator, cn, useFormatters, useToast } from '@ias/ui';
import { errorMessage } from '../../../lib/errors';
import { haptic } from '../../../lib/haptics';
import { todayLocal } from '../../../lib/time';
import { useJobAction } from '../api';
import { draftKey, useDraft } from '../drafts';
import { useFieldT, type FieldKey } from '../i18n';
import { DraftStatus } from './DraftStatus';
import {
  primaryAction,
  secondaryActions,
  startsOnLaterDay,
  unsignedEstimateWarning,
  type JobAction,
  type UnsignedEstimateWarning,
} from '../jobState';
import { STICKY_BAR_CLASS, useStickyBarSpace } from '../stickyBar';
import { summaryFromFindings } from '../workSummary';

const ACTION_ICON: Record<JobAction, ReactNode> = {
  en_route: <Truck aria-hidden />,
  start: <Play aria-hidden />,
  pause: <Pause aria-hidden />,
  resume: <Play aria-hidden />,
  complete: <CircleCheckBig aria-hidden />,
};

/** Why completing now leaves the unsigned estimate's work off the invoice. */
const UNSIGNED_TEXT: Record<UnsignedEstimateWarning['kind'], FieldKey> = {
  diagnosticOnly: 'field.complete.unsignedDiagnostic',
  notBilled: 'field.complete.unsignedNotBilled',
  partly: 'field.complete.unsignedPartly',
  draft: 'field.complete.unsignedDraft',
};

const ACTION_DONE: Partial<Record<JobAction, FieldKey>> = {
  en_route: 'field.action.enRouteDone',
  start: 'field.action.startDone',
  pause: 'field.action.pauseDone',
  resume: 'field.action.resumeDone',
};

export interface JobActionsProps {
  job: JobDetailDto;
  /** Photos still uploading (warned about before completing). */
  pendingUploads?: number;
  onCompleted?: (result: CompleteJobResultDto) => void;
  /** "bar": sticky bottom bar on phones; "inline": header buttons on desktop. */
  layout: 'bar' | 'inline';
}

/** The buttons that move the job forward. Status taps are optimistic; errors roll back with a message. */
export function JobActions({ job, pendingUploads = 0, onCompleted, layout }: JobActionsProps) {
  const t = useFieldT();
  const f = useFormatters();
  const toast = useToast();
  const action = useJobAction(job.id);
  const [completeOpen, setCompleteOpen] = useState(false);
  // "On my way" / "Start" message the customer at once: on a visit booked for another day they ask first.
  const laterDay = startsOnLaterDay(job, todayLocal());
  const [confirmLater, setConfirmLater] = useState<JobAction | null>(null);
  // Confirmations show inline next to the buttons: a toast would cover the next button on a phone.
  const [notice, setNotice] = useState<{ id: number; title: string; detail?: string } | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const primary = primaryAction(job);
  const secondary = secondaryActions(job);
  useStickyBarSpace(layout === 'bar' && Boolean(primary || secondary.length));

  const run = (name: JobAction, confirmed = false) => {
    haptic('tap');
    if (name === 'complete') {
      setCompleteOpen(true);
      return;
    }
    if (!confirmed && laterDay && (name === 'en_route' || name === 'start')) {
      setConfirmLater(name);
      return;
    }
    action.mutate(
      { action: name },
      {
        onSuccess: () => {
          haptic('success');
          const key = ACTION_DONE[name];
          if (key)
            setNotice({
              id: Date.now(),
              title: t(key),
              ...(name === 'en_route'
                ? { detail: t('field.action.enRouteDoneHint', { name: job.customer.displayName }) }
                : {}),
            });
        },
        onError: (e) => {
          haptic('warning');
          toast.error(t('field.action.failed'), errorMessage(e, t('field.error.generic')));
        },
      },
    );
  };

  const pendingAction = action.isPending ? action.variables?.action : undefined;
  const buttons = (
    <>
      {secondary.map((name) => (
        <Button
          key={name}
          variant="outline"
          size="lg"
          onClick={() => run(name)}
          loading={pendingAction === name}
          disabled={action.isPending}
          iconLeft={ACTION_ICON[name]}
          className={cn('press-tilt', layout === 'bar' && 'h-14! shrink-0 px-3! text-[0.9375rem]!')}
        >
          {t(`field.action.${name}`)}
        </Button>
      ))}
      {primary ? (
        <Button
          size="lg"
          onClick={() => run(primary)}
          loading={pendingAction === primary}
          disabled={action.isPending}
          iconLeft={ACTION_ICON[primary]}
          className={cn('press-tilt', layout === 'bar' && 'h-14! min-w-0 flex-1 px-4! text-base!')}
        >
          {t(`field.action.${primary}`)}
        </Button>
      ) : null}
    </>
  );

  /* A green flash over the bar when an action lands (the buttons morph to the next step underneath). */
  const flash = (
    <AnimatePresence>
      {notice ? (
        <motion.span
          key={notice.id}
          aria-hidden
          initial={{ opacity: 0.75 }}
          animate={{ opacity: 0 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 1, ease: 'easeOut' }}
          className="pointer-events-none absolute inset-0 rounded-[inherit] bg-success/30"
        />
      ) : null}
    </AnimatePresence>
  );

  const noticeView = (
    <AnimatePresence>
      {notice ? (
        <motion.p
          key={notice.id}
          role="status"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 4 }}
          transition={{ duration: 0.2 }}
          className={cn(
            'flex items-start gap-2 rounded-lg border border-success/30 bg-surface-1 px-3.5 py-2.5 text-sm shadow-card',
            layout === 'bar' ? 'mb-2' : 'basis-full',
          )}
        >
          <CircleCheckBig aria-hidden className="mt-0.5 size-4.5 shrink-0 text-success" />
          <span>
            <span className="font-bold text-fg">{notice.title}</span>
            {notice.detail ? <span className="text-muted"> · {notice.detail}</span> : null}
          </span>
        </motion.p>
      ) : null}
    </AnimatePresence>
  );

  const hasActions = Boolean(primary || secondary.length);
  return (
    <>
      {!hasActions ? null : layout === 'bar' ? (
        <div className={cn(STICKY_BAR_CLASS, '-mx-1 mt-2 lg:hidden')}>
          {noticeView}
          <div className="glass-strong relative flex gap-2 overflow-hidden rounded-pill border border-border p-1.5 shadow-pop">
            {buttons}
            {flash}
          </div>
        </div>
      ) : (
        <div className="relative flex flex-wrap justify-end gap-2.5 rounded-pill">
          {buttons}
          {noticeView}
          {flash}
        </div>
      )}
      <ConfirmDialog
        open={confirmLater !== null}
        onClose={() => setConfirmLater(null)}
        danger
        title={t('field.action.laterDayTitle', { date: job.window ? f.date(job.window.start, 'weekday') : '' })}
        description={t('field.action.laterDayBody', { name: job.customer.displayName })}
        confirmLabel={confirmLater ? t(`field.action.${confirmLater}`) : ''}
        onConfirm={() => {
          if (confirmLater) run(confirmLater, true);
        }}
      />
      <CompleteJobSheet
        job={job}
        open={completeOpen}
        pendingUploads={pendingUploads}
        onClose={() => setCompleteOpen(false)}
        onCompleted={(result) => {
          setCompleteOpen(false);
          onCompleted?.(result);
        }}
      />
    </>
  );
}

interface CompleteJobSheetProps {
  job: JobDetailDto;
  open: boolean;
  pendingUploads: number;
  onClose: () => void;
  onCompleted: (result: CompleteJobResultDto) => void;
}

function CompleteJobSheet({
  job,
  open,
  pendingUploads,
  onClose,
  onCompleted,
}: CompleteJobSheetProps) {
  const t = useFieldT();
  const toast = useToast();
  const action = useJobAction(job.id);
  const summary = useDraft(draftKey('job', job.id, 'summary'), job.workSummary ?? '', {
    isEmpty: (v) => !v.trim(),
  });
  const [error, setError] = useState<string | null>(null);
  const approved = job.estimates.find((e) => e.status === 'approved');
  const unsigned = unsignedEstimateWarning(job);

  const fillFromFindings = () => {
    const tc = createTranslator(job.customer.language);
    const text = summaryFromFindings(job.findings, job.equipment, job.customer.language, (type) =>
      tc(`equipment.type.${type}`),
    );
    if (text) summary.setValue((prev) => (prev.trim() ? `${prev.trim()}\n${text}` : text));
  };

  const submit = () => {
    const workSummary = summary.value.trim();
    if (!workSummary) {
      setError(t('field.complete.summaryRequired'));
      return;
    }
    setError(null);
    // mutateAsync: the promise settles even if this sheet's parent re-renders without actions (job completed).
    action
      .mutateAsync({ action: 'complete', body: { workSummary } })
      .then((result) => {
        summary.clear();
        haptic('success');
        const res = result as CompleteJobResultDto;
        toast.success(
          t('field.complete.done'),
          res.invoiceId ? t('field.complete.doneInvoice') : t('field.complete.doneNoInvoice'),
        );
        onCompleted(res);
      })
      .catch((e: unknown) => {
        haptic('warning');
        setError(errorMessage(e, t('field.error.generic')));
      });
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('field.complete.title')}
      description={t('field.complete.description', { customer: job.customer.displayName })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('field.common.cancel')}
          </Button>
          <Button
            size="lg"
            onClick={submit}
            loading={action.isPending}
            iconLeft={<Receipt aria-hidden />}
          >
            {t('field.complete.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 pb-2">
        <div>
          <Textarea
            label={t('field.complete.summary')}
            hint={t('field.complete.summaryHint', {
              language: t(`field.customer.language.${job.customer.language}`),
            })}
            value={summary.value}
            onChange={(e) => summary.setValue(e.target.value)}
            rows={5}
            autoGrow
            error={error ?? undefined}
            required
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            {job.findings.length ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={fillFromFindings}
                iconLeft={<Sparkles aria-hidden />}
              >
                {t('field.complete.fromFindings')}
              </Button>
            ) : (
              <span />
            )}
            <DraftStatus draft={summary} />
          </div>
        </div>

        {pendingUploads > 0 ? (
          <Notice tone="warning" icon={<TriangleAlert aria-hidden />}>
            {t('field.complete.uploading', { count: pendingUploads })}
          </Notice>
        ) : null}
        {unsigned ? (
          <Notice tone="warning" icon={<TriangleAlert aria-hidden />}>
            <span className="block font-bold">
              {t('field.complete.unsignedTitle', { number: unsigned.numbers })}
            </span>
            {t(UNSIGNED_TEXT[unsigned.kind])}
            <Link
              to={`/estimates/${unsigned.estimateId}/sign?from=${encodeURIComponent(`/field/jobs/${job.id}?tab=estimate`)}`}
              className="mt-2 flex min-h-11 items-center gap-1.5 font-semibold text-primary hover:underline"
            >
              <FileSignature aria-hidden />
              {t('field.complete.signFirst')}
            </Link>
          </Notice>
        ) : null}

        <div className="rounded-xl border border-primary/25 bg-primary/8 p-4">
          <div className="flex items-center gap-2 font-bold text-fg">
            <FileText aria-hidden className="size-4.5 text-primary" />
            {t('field.complete.nextTitle')}
          </div>
          <ul className="mt-2.5 flex flex-col gap-2 text-sm text-muted">
            <li className="flex gap-2">
              <CircleCheckBig aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
              <span>
                {approved
                  ? t('field.complete.nextInvoiceEstimate', { number: approved.displayNumber })
                  : t('field.complete.nextInvoice')}
              </span>
            </li>
            <li className="flex gap-2">
              <CircleCheckBig aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
              <span>{t('field.complete.nextRules')}</span>
            </li>
            <li className="flex gap-2">
              <CircleCheckBig aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
              <span>{t('field.complete.nextNotify')}</span>
            </li>
          </ul>
        </div>
      </div>
    </Sheet>
  );
}

function Notice({
  tone,
  icon,
  children,
}: {
  tone: 'warning' | 'info';
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        'flex gap-2.5 rounded-lg border px-3.5 py-3 text-sm [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0',
        tone === 'warning'
          ? 'border-warning/30 bg-warning/10 text-fg [&_svg]:text-warning'
          : 'border-info/30 bg-info/10 text-fg [&_svg]:text-info',
      )}
    >
      {icon}
      <span>{children}</span>
    </div>
  );
}
