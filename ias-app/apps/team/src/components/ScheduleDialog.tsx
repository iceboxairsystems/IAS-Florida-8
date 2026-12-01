import { useEffect, useState } from 'react';
import { CalendarClock, CheckCircle2, Loader2 } from 'lucide-react';
import { Button, DateInput, Dialog, TimeWindowPicker, useToast, type TimeWindow } from '@ias/ui';
import type { JobTechnicianDto, JobWindowDto, ScheduleResultDto } from '@ias/shared';
import { useScheduleJob, useTechnicians } from '../api/jobs';
import { useConflictCheck, useForceableBooking } from '../api/schedule';
import { errorMessage } from '../lib/errors';
import { localClock, localDate, todayLocal, zonedToUtc } from '../lib/time';
import { useAppT } from '../i18n';
import { ConflictDialog, ConflictPanel, useWarningText } from './ScheduleWarnings';
import { TechnicianPicker } from './TechnicianPicker';

export interface SchedulableJob {
  id: string;
  displayNumber: string;
  window: JobWindowDto | null;
  technicians: JobTechnicianDto[];
  estimatedMinutes: number;
  emergency: boolean;
}

/** Schedule or reschedule an existing job: date, arrival window, technicians, with overlap checks. */
export function ScheduleDialog({
  job,
  open,
  onClose,
  onDone,
  initial,
}: {
  job: SchedulableJob;
  open: boolean;
  onClose: () => void;
  onDone?: (result: ScheduleResultDto) => void;
  initial?: { date?: string; window?: TimeWindow; technicianIds?: string[] };
}) {
  const t = useAppT();
  const warningText = useWarningText();
  const toast = useToast();
  const technicians = useTechnicians();
  const schedule = useScheduleJob(job.id);
  const booking = useForceableBooking();

  const leadFirst = [...job.technicians].sort((a, b) => Number(b.isLead) - Number(a.isLead)).map((x) => x.id);
  const [date, setDate] = useState(initial?.date ?? (job.window ? localDate(job.window.start) : todayLocal()));
  const [window, setWindow] = useState<TimeWindow | null>(
    initial?.window ?? (job.window ? { start: localClock(job.window.start), end: localClock(job.window.end) } : null),
  );
  const [techIds, setTechIds] = useState<string[]>(initial?.technicianIds ?? leadFirst);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) setError(null);
  }, [open]);

  const start = window && date ? zonedToUtc(date, window.start) : null;
  const end = window && date ? zonedToUtc(date, window.end) : null;
  const check = useConflictCheck({ start, end, technicianIds: techIds, jobId: job.id });
  const conflicts = check.data?.conflicts ?? [];
  const warnings = check.data?.warnings ?? [];

  const finish = (result: ScheduleResultDto | null) => {
    if (!result) return;
    toast.success(t('scheduleForm.saved'));
    for (const w of result.warnings) toast.info(t('warning.title'), warningText(w));
    booking.clear();
    onDone?.(result);
    onClose();
  };

  const submit = async () => {
    if (!start || !end) return;
    setError(null);
    try {
      finish(
        await booking.run(
          (force) => schedule.mutateAsync({ start, end, technicianIds: techIds, ...(force ? { force: true } : {}) }),
          techIds.length ? conflicts : [],
        ),
      );
    } catch (err) {
      setError(errorMessage(err, t('common.errorRetry')));
    }
  };

  return (
    <>
      <Dialog
        open={open && !booking.pending}
        onClose={onClose}
        size="lg"
        title={t(job.window ? 'scheduleForm.rescheduleTitle' : 'scheduleForm.title', { number: job.displayNumber })}
        icon={
          <span className="grid size-12 place-items-center rounded-[14px] bg-primary/14 text-primary">
            <CalendarClock aria-hidden className="size-6" />
          </span>
        }
        footer={
          <>
            <Button variant="outline" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button onClick={submit} loading={schedule.isPending} disabled={!start || !end}>
              {t('scheduleForm.save')}
            </Button>
          </>
        }
      >
        <div className="grid gap-5">
          <DateInput label={t('jobForm.date')} value={date} onChange={setDate} shortcuts required />
          <TimeWindowPicker label={t('drawer.window')} value={window} onChange={setWindow} />
          <TechnicianPicker
            technicians={technicians.data}
            loading={technicians.isLoading}
            value={techIds}
            onChange={setTechIds}
            hint={t('jobForm.techniciansHint')}
          />
          <ScheduleCheckStatus loading={check.isFetching} ready={Boolean(check.data)} conflicts={conflicts.length} techs={techIds.length} />
          <ConflictPanel conflicts={conflicts} warnings={warnings} />
          {error ? (
            <p role="alert" className="rounded-md border border-danger/25 bg-danger/10 px-3.5 py-3 text-sm text-danger">
              {error}
            </p>
          ) : null}
        </div>
      </Dialog>
      <ConflictDialog
        open={Boolean(booking.pending)}
        conflicts={booking.pending?.conflicts ?? []}
        onClose={booking.clear}
        busy={schedule.isPending}
        onForce={async () => {
          if (!booking.pending) return;
          try {
            finish(await booking.pending.retry());
          } catch (err) {
            booking.clear();
            setError(errorMessage(err, t('common.errorRetry')));
          }
        }}
      />
    </>
  );
}

/** Small status line under the technician picker: checking / no overlaps. */
export function ScheduleCheckStatus({
  loading,
  ready,
  conflicts,
  techs,
}: {
  loading: boolean;
  ready: boolean;
  conflicts: number;
  techs: number;
}) {
  const t = useAppT();
  if (!techs) return null;
  if (loading)
    return (
      <p className="flex items-center gap-2 text-caption text-subtle" aria-live="polite">
        <Loader2 aria-hidden className="size-4 animate-spin" />
        {t('scheduleForm.checking')}
      </p>
    );
  if (ready && !conflicts)
    return (
      <p className="flex items-center gap-2 text-caption text-success" aria-live="polite">
        <CheckCircle2 aria-hidden className="size-4" />
        {t('scheduleForm.free')}
      </p>
    );
  return null;
}
