import { useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { Button, IconButton, PageHeader, ScheduleGrid, SegmentedControl, useFormatters, useT, useToast } from '../../src';
import { DEMO_NOW, jobs, technicians } from '../data';
import { useL } from '../i18n';

export function SchedulePage() {
  const L = useL();
  const t = useT();
  const f = useFormatters();
  const toast = useToast();
  const [view, setView] = useState<'day' | 'week'>(() =>
    new URLSearchParams(window.location.search).get('view') === 'week' ? 'week' : 'day',
  );

  return (
    <>
      <PageHeader
        title={L('Schedule', 'Agenda')}
        subtitle={L('Drag-free dispatch: tap a job to open it, tap an empty slot to book.', 'Toca un trabajo para abrirlo o un espacio libre para agendar.')}
        actions={
          <>
            <SegmentedControl
              aria-label={L('View', 'Vista')}
              value={view}
              onChange={setView}
              options={[
                { value: 'day', label: t('schedule.dayView') },
                { value: 'week', label: t('schedule.weekView'), icon: CalendarDays },
              ]}
            />
            <Button iconLeft={<Plus aria-hidden />}>{L('New job', 'Nuevo trabajo')}</Button>
          </>
        }
      >
        <div className="flex items-center gap-1">
          <IconButton label={L('Previous day', 'Día anterior')} icon={ChevronLeft} variant="outline" size="sm" />
          <IconButton label={L('Next day', 'Día siguiente')} icon={ChevronRight} variant="outline" size="sm" />
          <Button variant="ghost" size="sm">
            {t('date.today')}
          </Button>
          <span className="ml-2 font-display text-lg">{f.date(DEMO_NOW, 'weekday')}</span>
        </div>
      </PageHeader>
      <ScheduleGrid
        view={view}
        date={DEMO_NOW}
        now={DEMO_NOW}
        technicians={technicians}
        jobs={jobs}
        maxHeight="min(74dvh, 900px)"
        onJobClick={(job) => toast.info(job.title, `${job.customer} · ${f.timeRange(job.start, job.end)}`)}
        onSlotClick={(slot) => toast.success(L('New job', 'Nuevo trabajo'), `${slot.date} ${slot.time}`)}
      />
    </>
  );
}
