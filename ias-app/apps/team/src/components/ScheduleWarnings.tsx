import { AlertTriangle, CalendarX2, Info } from 'lucide-react';
import { Button, Dialog, useFormatters } from '@ias/ui';
import type { ScheduleConflictDto, ScheduleWarningDto } from '@ias/shared';
import { useAppT } from '../i18n';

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
              <li key={w.code}>{w.message}</li>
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
