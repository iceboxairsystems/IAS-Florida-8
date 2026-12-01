import { describe, expect, it } from 'vitest';
import { notificationPath, safeAppPath, teamPathFor } from './paths';

const ID = '3f1c2a4e-9b7d-4c1e-8a2b-0123456789ab';

describe('notification paths', () => {
  it('accepts in-app paths only', () => {
    expect(safeAppPath(`/jobs/${ID}`)).toBe(`/jobs/${ID}`);
    expect(safeAppPath('/requests?tab=new')).toBe('/requests?tab=new');
    for (const bad of ['https://evil.example', '//evil.example/x', '/\\evil', 'jobs/1', 'javascript:alert(1)', '/a b', 42, null]) {
      expect(safeAppPath(bad)).toBeNull();
    }
  });

  it('reads the path from the payload', () => {
    expect(notificationPath({ key: 'job_scheduled', path: `/jobs/${ID}` })).toBe(`/jobs/${ID}`);
    expect(notificationPath({ aps: { alert: 'x' } })).toBeNull();
    expect(notificationPath(undefined)).toBeNull();
  });

  it('sends technicians to their own job screen', () => {
    expect(teamPathFor(`/jobs/${ID}`, true)).toBe(`/jobs/${ID}`);
    expect(teamPathFor(`/jobs/${ID}`, false)).toBe(`/field/jobs/${ID}`);
    expect(teamPathFor(`/estimates/${ID}`, false)).toBe(`/estimates/${ID}`);
  });
});
