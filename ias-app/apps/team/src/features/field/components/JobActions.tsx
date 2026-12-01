import { useState, type ReactNode } from 'react';
import { CircleCheckBig, FileText, Pause, Play, Receipt, Sparkles, Truck, TriangleAlert } from 'lucide-react';
import type { CompleteJobResultDto, JobDetailDto } from '@ias/shared';
import { Button, Sheet, Textarea, createTranslator, cn, useToast } from '@ias/ui';
import { errorMessage } from '../../../lib/errors';
import { useJobAction } from '../api';
import { draftKey, useDraft } from '../drafts';
import { useFieldT, type FieldKey } from '../i18n';
import { primaryAction, secondaryActions, type JobAction } from '../jobState';
import { summaryFromFindings } from '../workSummary';

const ACTION_ICON: Record<JobAction, ReactNode> = {
  en_route: <Truck aria-hidden />,
  start: <Play aria-hidden />,
  pause: <Pause aria-hidden />,
  resume: <Play aria-hidden />,
  complete: <CircleCheckBig aria-hidden />,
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
  const toast = useToast();
  const action = useJobAction(job.id);
  const [completeOpen, setCompleteOpen] = useState(false);
  const primary = primaryAction(job);
  const secondary = secondaryActions(job);
  if (!primary && !secondary.length) return null;

  const run = (name: JobAction) => {
    if (name === 'complete') {
      setCompleteOpen(true);
      return;
    }
    action.mutate(
      { action: name },
      {
        onSuccess: () => {
          const key = ACTION_DONE[name];
          if (key) toast.success(t(key), name === 'en_route' ? t('field.action.enRouteDoneHint', { name: job.customer.displayName }) : undefined);
        },
        onError: (e) => toast.error(t('field.action.failed'), errorMessage(e, t('field.error.generic'))),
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
          className={cn(layout === 'bar' && 'h-14 shrink-0 px-5')}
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
          className={cn(layout === 'bar' && 'h-14 min-w-0 flex-1 text-[1.0625rem]')}
        >
          {t(`field.action.${primary}`)}
        </Button>
      ) : null}
    </>
  );

  return (
    <>
      {layout === 'bar' ? (
        <div className="sticky bottom-[calc(var(--ias-bottom-offset,0px)+0.75rem)] z-20 -mx-1 mt-2 lg:hidden">
          <div className="glass-strong flex gap-2 rounded-pill border border-border p-1.5 shadow-pop">{buttons}</div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2.5">{buttons}</div>
      )}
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

function CompleteJobSheet({ job, open, pendingUploads, onClose, onCompleted }: CompleteJobSheetProps) {
  const t = useFieldT();
  const toast = useToast();
  const action = useJobAction(job.id);
  const summary = useDraft(draftKey('job', job.id, 'summary'), job.workSummary ?? '', { isEmpty: (v) => !v.trim() });
  const [error, setError] = useState<string | null>(null);
  const approved = job.estimates.find((e) => e.status === 'approved');
  const unsigned = job.estimates.filter((e) => e.status === 'sent' || e.status === 'viewed');

  const fillFromFindings = () => {
    const tc = createTranslator(job.customer.language);
    const text = summaryFromFindings(job.findings, job.equipment, job.customer.language, (type) => tc(`equipment.type.${type}`));
    if (text) summary.setValue((prev) => (prev.trim() ? `${prev.trim()}\n${text}` : text));
  };

  const submit = () => {
    const workSummary = summary.value.trim();
    if (!workSummary) {
      setError(t('field.complete.summaryRequired'));
      return;
    }
    setError(null);
    action.mutate(
      { action: 'complete', body: { workSummary } },
      {
        onSuccess: (result) => {
          summary.clear();
          const res = result as CompleteJobResultDto;
          toast.success(t('field.complete.done'), res.invoiceId ? t('field.complete.doneInvoice') : t('field.complete.doneNoInvoice'));
          onCompleted(res);
        },
        onError: (e) => setError(errorMessage(e, t('field.error.generic'))),
      },
    );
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
          <Button size="lg" onClick={submit} loading={action.isPending} iconLeft={<Receipt aria-hidden />}>
            {t('field.complete.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 pb-2">
        <div>
          <Textarea
            label={t('field.complete.summary')}
            hint={t('field.complete.summaryHint', { language: t(`field.customer.language.${job.customer.language}`) })}
            value={summary.value}
            onChange={(e) => summary.setValue(e.target.value)}
            rows={5}
            autoGrow
            error={error ?? undefined}
            required
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            {job.findings.length ? (
              <Button variant="secondary" size="sm" onClick={fillFromFindings} iconLeft={<Sparkles aria-hidden />}>
                {t('field.complete.fromFindings')}
              </Button>
            ) : (
              <span />
            )}
            {summary.restored && summary.value ? <span className="text-caption text-subtle">{t('field.draft.restored')}</span> : null}
          </div>
        </div>

        {pendingUploads > 0 ? (
          <Notice tone="warning" icon={<TriangleAlert aria-hidden />}>
            {t('field.complete.uploading', { count: pendingUploads })}
          </Notice>
        ) : null}
        {unsigned.length ? (
          <Notice tone="warning" icon={<TriangleAlert aria-hidden />}>
            {t('field.complete.unsigned', { number: unsigned.map((e) => e.displayNumber).join(', ') })}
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
              <span>{approved ? t('field.complete.nextInvoiceEstimate', { number: approved.displayNumber }) : t('field.complete.nextInvoice')}</span>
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

function Notice({ tone, icon, children }: { tone: 'warning' | 'info'; icon: ReactNode; children: ReactNode }) {
  return (
    <div
      className={cn(
        'flex gap-2.5 rounded-lg border px-3.5 py-3 text-sm [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0',
        tone === 'warning' ? 'border-warning/30 bg-warning/10 text-fg [&_svg]:text-warning' : 'border-info/30 bg-info/10 text-fg [&_svg]:text-info',
      )}
    >
      {icon}
      <span>{children}</span>
    </div>
  );
}
