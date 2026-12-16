import type { ReactNode } from 'react';
import {
  CalendarCheck,
  CalendarClock,
  CircleCheckBig,
  CircleX,
  FilePlus2,
  Pause,
  Play,
  PlayCircle,
  RotateCcw,
  StickyNote,
  Truck,
  UserMinus,
  UserPlus,
  type LucideIcon,
} from 'lucide-react';
import type { JobEventType } from '@ias/shared';
import type { UiStringKey } from '../i18n/strings';
import { cn } from '../lib/cn';
import { renderIcon, type IconLike } from '../lib/icon';
import { toneSoft, type Tone } from '../lib/tones';
import { type DateLike } from '../lib/datetime';
import { useT } from '../providers/I18nProvider';
import { useFormatters } from '../providers/useFormatters';

export const JOB_EVENT_META: Record<JobEventType, { icon: LucideIcon; tone: Tone; labelKey: UiStringKey }> = {
  created: { icon: FilePlus2, tone: 'neutral', labelKey: 'event.created' },
  scheduled: { icon: CalendarCheck, tone: 'primary', labelKey: 'event.scheduled' },
  rescheduled: { icon: CalendarClock, tone: 'warning', labelKey: 'event.rescheduled' },
  assigned: { icon: UserPlus, tone: 'primary', labelKey: 'event.assigned' },
  unassigned: { icon: UserMinus, tone: 'neutral', labelKey: 'event.unassigned' },
  en_route: { icon: Truck, tone: 'violet', labelKey: 'event.en_route' },
  started: { icon: Play, tone: 'accent', labelKey: 'event.started' },
  paused: { icon: Pause, tone: 'warning', labelKey: 'event.paused' },
  resumed: { icon: PlayCircle, tone: 'accent', labelKey: 'event.resumed' },
  completed: { icon: CircleCheckBig, tone: 'success', labelKey: 'event.completed' },
  canceled: { icon: CircleX, tone: 'danger', labelKey: 'event.canceled' },
  reopened: { icon: RotateCcw, tone: 'primary', labelKey: 'event.reopened' },
  note: { icon: StickyNote, tone: 'info', labelKey: 'event.note' },
};

export interface TimelineItem {
  id: string;
  /** A job event type fills icon, color and title automatically. */
  type?: JobEventType;
  title?: ReactNode;
  description?: ReactNode;
  time?: DateLike;
  /** Who did it: "Carlos R." */
  actor?: ReactNode;
  icon?: IconLike;
  tone?: Tone;
}

export interface TimelineProps {
  items: TimelineItem[];
  /** Highlight the newest (first) item with a glow. */
  highlightLatest?: boolean;
  className?: string;
}

/** Vertical event history (job events, payments, messages). Newest first is recommended. */
export function Timeline({ items, highlightLatest = true, className }: TimelineProps) {
  const t = useT();
  const f = useFormatters();
  return (
    <ol className={cn('relative flex flex-col', className)}>
      {items.map((item, index) => {
        const meta = item.type ? JOB_EVENT_META[item.type] : undefined;
        const tone = item.tone ?? meta?.tone ?? 'neutral';
        const icon = item.icon ?? meta?.icon;
        const title = item.title ?? (meta ? t(meta.labelKey) : '');
        const last = index === items.length - 1;
        const latest = highlightLatest && index === 0;
        const [softBg, softText, softBorder] = toneSoft[tone].split(' ');
        return (
          <li key={item.id} className="relative flex gap-3.5 pb-5 last:pb-0">
            {!last ? (
              <span aria-hidden className="absolute top-10 bottom-1 left-[17px] w-px bg-gradient-to-b from-border-strong/70 to-border" />
            ) : null}
            <span
              className={cn(
                'relative z-[1] grid size-9 shrink-0 place-items-center rounded-full border bg-surface-1 [&_svg]:size-4',
                softText,
                softBorder,
                latest && 'shadow-[0_0_20px_-4px_currentColor]',
              )}
            >
              <span className={cn('absolute inset-0 rounded-full', softBg)} aria-hidden />
              <span className="relative">{renderIcon(icon, { strokeWidth: 2.2 })}</span>
            </span>
            <div className="flex min-w-0 flex-1 flex-col pt-1.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                <span className="text-[0.9375rem] leading-snug font-semibold text-fg">{title}</span>
                {item.time ? (
                  <time dateTime={new Date(item.time).toISOString()} className="text-caption text-subtle tabular-nums">
                    {f.dateTime(item.time)}
                  </time>
                ) : null}
              </div>
              {item.actor ? <span className="text-caption text-muted">{item.actor}</span> : null}
              {item.description ? <div className="mt-1 text-sm leading-relaxed text-muted">{item.description}</div> : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
