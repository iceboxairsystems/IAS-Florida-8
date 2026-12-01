import { AlertTriangle, CalendarX2, Info } from 'lucide-react';
import { Button, Dialog, useFormatters } from '@ias/ui';
import { parseClock, type ScheduleConflictDto, type ScheduleWarningDto } from '@ias/shared';
import { useSettings } from '../api/schedule';
import { useAppT } from '../i18n';

/**
 * Text of a booking warning in the app's language, by its code. The API's
 * `message` is English: it is shown only for codes this app doesn't know yet.
 */
export function useWarningText(): (warning: ScheduleWarningDto) => string {
  const t = useAppT();
  const f = useFormatters();
  const settings = useSettings().data?.settings;
  return (warning) => {
    switch (warning.code) {
      case 'in_the_past':
        return t('warning.in_the_past');
      case 'after_hours':
        return t('warning.after_hours');
      case 'outside_emergency_dispatch':
        return settings
          ? t('warning.outside_emergency_dispatch', {
              hours: f.clockRange(parseClock(settings.emergencyDispatchFrom), parseClock(settings.emergencyDispatchUntil)),
            })
          : t('warning.outside_emergency_dispatch_short');
      default:
        return warning.message;
    }
  };
}

/** Inline list of schedule overlaps (from the live conflict check or a 409). */
export function ConflictList({ conflicts }: { conflicts: ScheduleConflictDto[] }) {
  const t = useAppT();
  const f = useFormatters();
  return (
    <ul className="grid gap-1.5">
      {conflicts.map((c) => (
        <li key={`${c.technicianId}-${c.jobId}`} className="flex items-start gap-2 text-sm">
          <CalendarX2 aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            {t('conflict.item', {
              tech: c.technicianName,
              job: `${c.displayNumber} ${c.summary}`,
              time: f.timeRange(c.start, c.end),
            })}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Warning panel shown inside scheduling forms while the chosen window overlaps. */
export function ConflictPanel({ conflicts, warnings = [] }: { conflicts: ScheduleConflictDto[]; warnings?: ScheduleWarningDto[] }) {
  const t = useAppT();
  const warningText = useWarningText();
  if (!conflicts.length && !warnings.length) return null;
  return (
    <div className="grid gap-3">
      {conflicts.length ? (
        <div role="alert" className="rounded-md border border-warning/35 bg-warning/10 px-4 py-3 text-warning">
          <div className="mb-1.5 flex items-center gap-2 font-semibold">
            <AlertTriangle aria-hidden className="size-4" />
            {t('conflict.title')}
          </div>
          <p className="mb-2 text-sm">{t('conflict.body')}</p>
          <ConflictList conflicts={conflicts} />
        </div>
      ) : null}
      {warnings.length ? (
        <div className="rounded-md border border-info/30 bg-info/10 px-4 py-3 text-sm text-info">
          <div className="mb-1 flex items-center gap-2 font-semibold">
            <Info aria-hidden className="size-4" />
            {t('warning.title')}
          </div>
          <ul className="grid gap-1">
            {warnings.map((w) => (
              <li key={w.code}>{warningText(w)}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** Asks "Schedule anyway?" after the API refused a booking with overlaps (409). */
export function ConflictDialog({
  open,
  conflicts,
  onClose,
  onForce,
  busy,
}: {
  open: boolean;
  conflicts: ScheduleConflictDto[];
  onClose: () => void;
  onForce: () => void;
  busy?: boolean;
}) {
  const t = useAppT();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      role="alertdialog"
      title={t('conflict.title')}
      description={t('conflict.body')}
      icon={
        <span className="grid size-12 place-items-center rounded-[14px] bg-warning/14 text-warning">
          <AlertTriangle aria-hidden className="size-6" />
        </span>
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('conflict.change')}
          </Button>
          <Button onClick={onForce} loading={busy}>
            {t('conflict.force')}
          </Button>
        </>
      }
    >
      <div className="rounded-md border border-warning/30 bg-warning/8 px-4 py-3 text-warning">
        <ConflictList conflicts={conflicts} />
      </div>
      <p className="mt-3 text-sm text-muted">{t('conflict.question')}</p>
    </Dialog>
  );
}
