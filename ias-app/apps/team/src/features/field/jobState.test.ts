import { describe, expect, it } from 'vitest';
import type { JobStatus } from '@ias/shared';
import {
  JOB_ACTIONS,
  applyAction,
  canPerform,
  isFieldEditable,
  isPaused,
  pickNextJob,
  primaryAction,
  secondaryActions,
  startsOnLaterDay,
  stepIndex,
  unsignedEstimateWarning,
  type JobAction,
  type JobStateLike,
} from './jobState';

const job = (status: JobStatus, paused = false): JobStateLike => ({
  status,
  pausedAt: paused ? '2026-12-01T15:00:00.000Z' : null,
});

describe('job workflow state machine', () => {
  const allowed: [string, JobStateLike, JobAction[]][] = [
    ['unscheduled', job('unscheduled'), []],
    ['scheduled', job('scheduled'), ['en_route', 'start']],
    ['en route', job('en_route'), ['start']],
    ['in progress', job('in_progress'), ['pause', 'complete']],
    ['paused', job('in_progress', true), ['resume', 'complete']],
    ['completed', job('completed'), []],
    ['canceled', job('canceled'), []],
  ];

  it.each(allowed)('allows exactly the right actions when %s', (_name, state, actions) => {
    expect(JOB_ACTIONS.filter((a) => canPerform(state, a))).toEqual(actions);
  });

  it('offers one big primary action per state', () => {
    expect(primaryAction(job('scheduled'))).toBe('en_route');
    expect(primaryAction(job('en_route'))).toBe('start');
    expect(primaryAction(job('in_progress'))).toBe('complete');
    expect(primaryAction(job('in_progress', true))).toBe('resume');
    expect(primaryAction(job('completed'))).toBeNull();
    expect(primaryAction(job('canceled'))).toBeNull();
  });

  it('secondary actions are always allowed and never repeat the primary one', () => {
    for (const [, state] of allowed) {
      for (const action of secondaryActions(state)) {
        expect(canPerform(state, action)).toBe(true);
        expect(action).not.toBe(primaryAction(state));
      }
    }
  });

  it('reads the paused flag from list summaries too', () => {
    expect(isPaused({ status: 'in_progress', paused: true })).toBe(true);
    expect(isPaused({ status: 'scheduled', paused: true })).toBe(false);
  });

  it('applies each action optimistically', () => {
    const now = new Date('2026-12-01T15:30:00.000Z');
    expect(applyAction(job('scheduled'), 'en_route', now)).toEqual({
      status: 'en_route',
      enRouteAt: now.toISOString(),
    });
    expect(applyAction(job('en_route'), 'start', now)).toMatchObject({
      status: 'in_progress',
      startedAt: now.toISOString(),
      pausedAt: null,
    });
    expect(applyAction(job('in_progress'), 'pause', now)).toMatchObject({
      status: 'in_progress',
      pausedAt: now.toISOString(),
      paused: true,
    });
    expect(applyAction(job('in_progress', true), 'resume', now)).toMatchObject({
      pausedAt: null,
      paused: false,
    });
    expect(applyAction(job('in_progress', true), 'complete', now)).toMatchObject({
      status: 'completed',
      completedAt: now.toISOString(),
      pausedAt: null,
    });
  });

  it('refuses impossible transitions (the server would too)', () => {
    expect(() => applyAction(job('completed'), 'start')).toThrow();
    expect(() => applyAction(job('scheduled'), 'complete')).toThrow();
    expect(() => applyAction(job('in_progress', true), 'pause')).toThrow();
  });

  it('places the stepper', () => {
    expect(stepIndex(job('scheduled'))).toBe(0);
    expect(stepIndex(job('en_route'))).toBe(1);
    expect(stepIndex(job('in_progress'))).toBe(2);
    expect(stepIndex(job('completed'))).toBe(4);
  });

  it('locks field edits once the job is finished', () => {
    expect(isFieldEditable(job('in_progress'))).toBe(true);
    expect(isFieldEditable(job('completed'))).toBe(false);
    expect(isFieldEditable(job('canceled'))).toBe(false);
  });

  it('picks the job to focus on: working, then on the way, then the earliest scheduled', () => {
    const w = (start: string) => ({ start, end: start });
    const list = [
      { id: 'a', status: 'scheduled' as const, window: w('2026-12-01T13:00:00Z') },
      { id: 'b', status: 'completed' as const, window: w('2026-12-01T11:00:00Z') },
      { id: 'c', status: 'scheduled' as const, window: w('2026-12-01T12:00:00Z') },
    ];
    expect(pickNextJob(list)?.id).toBe('c');
    expect(
      pickNextJob([
        ...list,
        { id: 'd', status: 'en_route' as const, window: w('2026-12-01T18:00:00Z') },
      ])?.id,
    ).toBe('d');
    expect(
      pickNextJob([...list, { id: 'e', status: 'in_progress' as const, window: null }])?.id,
    ).toBe('e');
    expect(pickNextJob([list[1]!])).toBeNull();
  });
});

describe('unsignedEstimateWarning', () => {
  const est = (displayNumber: string, status: string) => ({ id: `id-${displayNumber}`, displayNumber, status });
  const base = { diagnosticVisit: true, membership: null };

  it('says nothing when every estimate is signed or closed', () => {
    expect(unsignedEstimateWarning({ ...base, estimates: [] })).toBeNull();
    expect(unsignedEstimateWarning({ ...base, estimates: [est('E-1', 'approved'), est('E-3', 'declined'), est('E-4', 'expired')] })).toBeNull();
  });

  it('warns about a draft built on site that was never sent or signed', () => {
    expect(unsignedEstimateWarning({ ...base, estimates: [est('E-2', 'draft')] })).toEqual({
      kind: 'draft',
      numbers: 'E-2',
      estimateId: 'id-E-2',
    });
    // A draft next to a sent one: the draft explains the risk best; the link goes to the first unsigned one.
    expect(unsignedEstimateWarning({ ...base, estimates: [est('E-1', 'sent'), est('E-2', 'draft')] })?.kind).toBe('draft');
    // Another estimate is signed: only that one is billed, draft or not.
    expect(unsignedEstimateWarning({ ...base, estimates: [est('E-1', 'approved'), est('E-2', 'draft')] })?.kind).toBe('partly');
  });

  it('warns that only the diagnostic is billed when the customer signed nothing', () => {
    expect(unsignedEstimateWarning({ ...base, estimates: [est('E-1', 'sent'), est('E-2', 'viewed')] })).toEqual({
      kind: 'diagnosticOnly',
      numbers: 'E-1, E-2',
      estimateId: 'id-E-1',
    });
  });

  it("warns that the work isn't billed when there is no diagnostic fee (not a diagnostic visit, or a member)", () => {
    expect(unsignedEstimateWarning({ ...base, diagnosticVisit: false, estimates: [est('E-1', 'sent')] })?.kind).toBe('notBilled');
    expect(
      unsignedEstimateWarning({ ...base, membership: { plan: 'deep_freeze', status: 'active' }, estimates: [est('E-1', 'sent')] })?.kind,
    ).toBe('notBilled');
  });

  it('only flags the unsigned one when another estimate is signed', () => {
    expect(unsignedEstimateWarning({ ...base, estimates: [est('E-1', 'approved'), est('E-2', 'sent')] })).toEqual({
      kind: 'partly',
      numbers: 'E-2',
      estimateId: 'id-E-2',
    });
  });
});

describe('startsOnLaterDay', () => {
  it('is true only when the window starts on a later Miami day', () => {
    expect(startsOnLaterDay({ window: { start: '2026-12-20T15:00:00.000Z' } }, '2026-12-16')).toBe(true);
    expect(startsOnLaterDay({ window: { start: '2026-12-16T23:30:00.000Z' } }, '2026-12-16')).toBe(false);
    // 00:30 UTC on the 17th is still the evening of the 16th in Miami.
    expect(startsOnLaterDay({ window: { start: '2026-12-17T00:30:00.000Z' } }, '2026-12-16')).toBe(false);
    expect(startsOnLaterDay({ window: { start: '2026-12-15T15:00:00.000Z' } }, '2026-12-16')).toBe(false);
    expect(startsOnLaterDay({ window: null }, '2026-12-16')).toBe(false);
  });
});
