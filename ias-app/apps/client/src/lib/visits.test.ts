import { describe, expect, it } from 'vitest';
import { dayPart, emergencyDispatchOpen, firstName, isLiveStatus, joinNames, relativeDay, requestKindForJob, visitStageIndex } from './visits';

describe('visits', () => {
  it('maps statuses to progress steps', () => {
    expect(visitStageIndex('scheduled')).toBe(0);
    expect(visitStageIndex('en_route')).toBe(1);
    expect(visitStageIndex('in_progress')).toBe(2);
    expect(visitStageIndex('completed')).toBe(3);
    expect(visitStageIndex('canceled')).toBe(-1);
    expect(isLiveStatus('en_route')).toBe(true);
    expect(isLiveStatus('scheduled')).toBe(false);
  });
  it('greets by the hour in Miami, whatever the device zone', () => {
    expect(dayPart('2026-12-01T13:00:00Z')).toBe('morning'); // 8 AM EST
    expect(dayPart('2026-12-01T19:00:00Z')).toBe('afternoon'); // 2 PM
    expect(dayPart('2026-12-02T01:00:00Z')).toBe('evening'); // 8 PM
  });
  it('says today or tomorrow by the Miami calendar', () => {
    const now = '2026-12-16T15:00:00Z'; // Wed Dec 16, 10 AM in Miami
    expect(relativeDay('2026-12-16T18:00:00Z', now)).toBe('today'); // 1 PM
    expect(relativeDay('2026-12-17T03:30:00Z', now)).toBe('today'); // 10:30 PM Miami, already Dec 17 in UTC
    expect(relativeDay('2026-12-17T13:00:00Z', now)).toBe('tomorrow');
    expect(relativeDay('2026-12-18T13:00:00Z', now)).toBeNull();
    expect(relativeDay('2026-12-15T13:00:00Z', now)).toBeNull();
  });
  it('knows when emergency dispatch is open (until 10 PM)', () => {
    expect(emergencyDispatchOpen('07:00', '22:00', '2026-12-02T02:30:00Z')).toBe(true); // 9:30 PM
    expect(emergencyDispatchOpen('07:00', '22:00', '2026-12-02T03:30:00Z')).toBe(false); // 10:30 PM
  });
  it('writes names naturally', () => {
    expect(firstName('María Rodríguez')).toBe('María');
    expect(joinNames(['Carlos'], 'and')).toBe('Carlos');
    expect(joinNames(['Carlos', 'Mike'], 'y')).toBe('Carlos y Mike');
    expect(joinNames(['Ana', 'Carlos', 'Mike'], 'and')).toBe('Ana, Carlos and Mike');
    expect(requestKindForJob('commercial_maintenance')).toBe('maintenance');
    expect(requestKindForJob('service_call')).toBe('repair');
  });
});
