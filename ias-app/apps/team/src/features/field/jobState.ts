/**
 * The technician's job workflow as a tiny state machine:
 *
 *   scheduled ──en route──▶ en_route ──start──▶ in_progress ──complete──▶ completed
 *        └──────────────start─────────────────▶     │  ▲
 *                                              pause │  │ resume
 *                                                    ▼  │
 *                                           in_progress (paused)
 *
 * The API enforces the same rules (jobs/service.ts); the app uses this module
 * to choose which buttons to show and to update the screen before the server
 * answers (optimistic UI, rolled back on error).
 */
import type { JobStatus } from '@ias/shared';
import { localDate } from '../../lib/time';

export type JobAction = 'en_route' | 'start' | 'pause' | 'resume' | 'complete';

export const JOB_ACTIONS: readonly JobAction[] = [
  'en_route',
  'start',
  'pause',
  'resume',
  'complete',
];

/** API path segment for each action: POST /team/jobs/:id/<segment>. */
export const JOB_ACTION_PATH: Record<JobAction, string> = {
  en_route: 'en-route',
  start: 'start',
  pause: 'pause',
  resume: 'resume',
  complete: 'complete',
};

export interface JobStateLike {
  status: JobStatus;
  /** Set while the job is paused (status stays in_progress). */
  pausedAt?: string | null;
  /** Job summaries carry a boolean instead of the timestamp. */
  paused?: boolean;
  enRouteAt?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
}

export function isPaused(job: JobStateLike): boolean {
  return job.status === 'in_progress' && (Boolean(job.pausedAt) || job.paused === true);
}

/** Whether the action is allowed from the job's current state. */
export function canPerform(job: JobStateLike, action: JobAction): boolean {
  switch (action) {
    case 'en_route':
      return job.status === 'scheduled';
    case 'start':
      return job.status === 'scheduled' || job.status === 'en_route';
    case 'pause':
      return job.status === 'in_progress' && !isPaused(job);
    case 'resume':
      return isPaused(job);
    case 'complete':
      return job.status === 'in_progress';
  }
}

/** The one big button for the current state (null when the job is finished). */
export function primaryAction(job: JobStateLike): JobAction | null {
  switch (job.status) {
    case 'scheduled':
      return 'en_route';
    case 'en_route':
      return 'start';
    case 'in_progress':
      return isPaused(job) ? 'resume' : 'complete';
    default:
      return null;
  }
}

/** Smaller extra actions next to the primary one. */
export function secondaryActions(job: JobStateLike): JobAction[] {
  switch (job.status) {
    case 'scheduled':
      // Already at the door (e.g. two jobs in the same building): start without "on the way".
      return ['start'];
    case 'in_progress':
      return isPaused(job) ? ['complete'] : ['pause'];
    default:
      return [];
  }
}

/** Stepper position: 0 scheduled, 1 on the way, 2 working, 4 = every step done. */
export function stepIndex(job: JobStateLike): number {
  switch (job.status) {
    case 'unscheduled':
    case 'scheduled':
      return 0;
    case 'en_route':
      return 1;
    case 'in_progress':
      return 2;
    case 'completed':
      return 4;
    case 'canceled':
      return 0;
  }
}

/**
 * What the job looks like right after the action, before the server answers.
 * Returns only the fields that change.
 */
export function applyAction(
  job: JobStateLike,
  action: JobAction,
  now: Date = new Date(),
): Pick<
  JobStateLike,
  'status' | 'pausedAt' | 'paused' | 'enRouteAt' | 'startedAt' | 'completedAt'
> {
  if (!canPerform(job, action)) {
    throw new Error(`Can't ${action} a job that is ${isPaused(job) ? 'paused' : job.status}`);
  }
  const at = now.toISOString();
  switch (action) {
    case 'en_route':
      return { status: 'en_route', enRouteAt: at };
    case 'start':
      return { status: 'in_progress', startedAt: at, pausedAt: null, paused: false };
    case 'pause':
      return { status: 'in_progress', pausedAt: at, paused: true };
    case 'resume':
      return { status: 'in_progress', pausedAt: null, paused: false };
    case 'complete':
      return { status: 'completed', completedAt: at, pausedAt: null, paused: false };
  }
}

/** Findings, photos and on-site equipment can be changed until the job is completed. */
export function isFieldEditable(job: JobStateLike): boolean {
  return job.status !== 'completed' && job.status !== 'canceled';
}

/** Open jobs first (the one in progress, then on the way, then by window), finished ones last. */
export function jobSortRank(job: JobStateLike): number {
  switch (job.status) {
    case 'in_progress':
      return 0;
    case 'en_route':
      return 1;
    case 'scheduled':
    case 'unscheduled':
      return 2;
    case 'completed':
      return 3;
    case 'canceled':
      return 4;
  }
}

/** The job the technician should focus on now: in progress, else on the way, else the next scheduled. */
export function pickNextJob<T extends JobStateLike & { window: { start: string } | null }>(
  jobs: readonly T[],
): T | null {
  const open = jobs.filter((j) => jobSortRank(j) <= 2);
  if (!open.length) return null;
  return [...open].sort((a, b) => {
    const rank = jobSortRank(a) - jobSortRank(b);
    if (rank) return rank;
    return (
      (a.window ? Date.parse(a.window.start) : Infinity) -
      (b.window ? Date.parse(b.window.start) : Infinity)
    );
  })[0]!;
}

/** What the "Complete job" sheet says about estimates the customer hasn't signed. */
export interface UnsignedEstimateWarning {
  /** - `diagnosticOnly`: nothing is signed, so the invoice is just the diagnostic visit (plus any after-hours fee).
   *  - `notBilled`: nothing is signed and no diagnostic fee applies: the estimate's work isn't billed.
   *  - `partly`: another estimate is signed; only that one is billed.
   *  - `draft`: an estimate was built on site but never sent or signed: its work isn't billed. */
  kind: 'diagnosticOnly' | 'notBilled' | 'partly' | 'draft';
  /** "E-1002, E-1003" */
  numbers: string;
  /** The first unsigned estimate, to let the customer sign it now. */
  estimateId: string;
}

/**
 * Estimates the customer hasn't signed: drafts built on site (the common case: never sent) and
 * estimates sent or being viewed. Completing the job bills only signed work, so the technician
 * is warned first.
 */
export function unsignedEstimateWarning(job: {
  estimates: { id: string; displayNumber: string; status: string }[];
  diagnosticVisit: boolean;
  membership: { plan: string; status: string } | null;
}): UnsignedEstimateWarning | null {
  const unsigned = job.estimates.filter(
    (e) => e.status === 'draft' || e.status === 'sent' || e.status === 'viewed',
  );
  if (!unsigned.length) return null;
  const numbers = unsigned.map((e) => e.displayNumber).join(', ');
  const estimateId = unsigned[0]!.id;
  if (job.estimates.some((e) => e.status === 'approved')) return { kind: 'partly', numbers, estimateId };
  if (unsigned.some((e) => e.status === 'draft')) return { kind: 'draft', numbers, estimateId };
  const member = job.membership?.plan === 'deep_freeze' && job.membership.status === 'active';
  return { kind: job.diagnosticVisit && !member ? 'diagnosticOnly' : 'notBilled', numbers, estimateId };
}

/**
 * True when the arrival window starts on a later Miami day than `today` (YYYY-MM-DD): "on my way"
 * and "start" then need a confirmation, because they message the customer right away.
 */
export function startsOnLaterDay(job: { window: { start: string } | null }, today: string): boolean {
  return Boolean(job.window) && localDate(job.window!.start) > today;
}
