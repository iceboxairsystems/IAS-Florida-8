/** Helpers for visits (jobs) as the customer sees them. Times are Miami time. */
import type { JobStatus, JobType, ServiceRequestKind } from '@ias/shared';
import { addDays, zonedParts, type DateLike } from '@ias/ui';

/** Progress steps shown on a visit: booked → on the way → working → done. */
export const VISIT_STAGES = ['scheduled', 'en_route', 'in_progress', 'completed'] as const;
export type VisitStage = (typeof VISIT_STAGES)[number];

/** Index in VISIT_STAGES (unscheduled counts as booked; canceled has no stage). */
export function visitStageIndex(status: JobStatus): number {
  switch (status) {
    case 'unscheduled':
    case 'scheduled':
      return 0;
    case 'en_route':
      return 1;
    case 'in_progress':
      return 2;
    case 'completed':
      return 3;
    case 'canceled':
      return -1;
  }
}

/** Something is happening right now (refresh often, animate). */
export function isLiveStatus(status: JobStatus): boolean {
  return status === 'en_route' || status === 'in_progress';
}

/** How often to refresh a visit's status. */
export function visitRefreshMs(status: JobStatus | undefined): number | false {
  if (!status) return false;
  if (isLiveStatus(status)) return 20_000;
  if (status === 'scheduled') return 60_000;
  return false;
}

export type DayPart = 'morning' | 'afternoon' | 'evening';

/** Greeting by the hour in Miami. */
export function dayPart(now: DateLike = new Date()): DayPart {
  const hour = Math.floor(zonedParts(now).minutes / 60);
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 18) return 'afternoon';
  return 'evening';
}

/** 'today' or 'tomorrow' when the moment falls on that Miami day, otherwise null. */
export function relativeDay(value: DateLike, now: DateLike = new Date()): 'today' | 'tomorrow' | null {
  const day = zonedParts(value).date;
  const today = zonedParts(now).date;
  if (day === today) return 'today';
  if (day === addDays(today, 1)) return 'tomorrow';
  return null;
}

/** "María Rodríguez" → "María". */
export function firstName(name: string | null | undefined): string {
  return (name ?? '').trim().split(/\s+/)[0] ?? '';
}

/** "Carlos", "Carlos and Mike", "Carlos, Mike and Ana" (or Spanish "y"). */
export function joinNames(names: string[], and: string): string {
  const clean = names.filter(Boolean);
  if (clean.length <= 1) return clean[0] ?? '';
  return `${clean.slice(0, -1).join(', ')} ${and} ${clean[clean.length - 1]}`;
}

/** The request kind that matches a visit type (for "book again"). */
export function requestKindForJob(type: JobType): ServiceRequestKind {
  switch (type) {
    case 'maintenance':
    case 'commercial_maintenance':
      return 'maintenance';
    case 'installation':
      return 'installation';
    case 'emergency':
      return 'emergency';
    case 'estimate_visit':
      return 'estimate';
    default:
      return 'repair';
  }
}

/**
 * Emergency dispatch runs every day until `until` ("22:00"), Miami time.
 * Returns true when dispatch is open right now.
 */
export function emergencyDispatchOpen(from: string, until: string, now: DateLike = new Date()): boolean {
  const toMin = (hhmm: string) => {
    const [h = 0, m = 0] = hhmm.split(':').map(Number);
    return h * 60 + m;
  };
  const minutes = zonedParts(now).minutes;
  return minutes >= toMin(from) && minutes < toMin(until);
}
