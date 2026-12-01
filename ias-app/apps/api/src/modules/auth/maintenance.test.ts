import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { actionTokens, otpCodes, sessions } from '../../db/schema';
import { setupTestApp, type TestContext } from '../../../test/helpers';
import { purgeExpiredAuthRecords } from './maintenance';

let t: TestContext;
beforeAll(async () => {
  t = await setupTestApp();
});
beforeEach(async () => t.reset());
afterAll(async () => t.close());

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);

describe('purgeExpiredAuthRecords', () => {
  it('deletes long-expired sessions, codes and links and keeps live ones', async () => {
    const staff = await t.staff('technician');
    await t.db.insert(sessions).values([
      { tokenHash: 'old-expired', subjectType: 'staff', subjectId: staff.id, expiresAt: ago(31) },
      {
        tokenHash: 'old-revoked',
        subjectType: 'staff',
        subjectId: staff.id,
        expiresAt: ago(-5),
        revokedAt: ago(40),
      },
      {
        tokenHash: 'long-idle',
        subjectType: 'portal',
        subjectId: staff.id,
        expiresAt: ago(-90),
        lastSeenAt: ago(91),
      },
      {
        tokenHash: 'recently-revoked',
        subjectType: 'staff',
        subjectId: staff.id,
        expiresAt: ago(-5),
        revokedAt: ago(2),
      },
    ]);
    await t.db.insert(otpCodes).values([
      {
        purpose: 'portal_login',
        destination: '+13055550101',
        codeHash: 'a',
        expiresAt: ago(2),
        createdAt: ago(2),
      },
      {
        purpose: 'portal_login',
        destination: '+13055550101',
        codeHash: 'b',
        expiresAt: ago(-0.01),
      },
    ]);
    await t.db.insert(actionTokens).values([
      { tokenHash: 'x1', purpose: 'staff_invite', staffUserId: staff.id, expiresAt: ago(31) },
      { tokenHash: 'x2', purpose: 'staff_invite', staffUserId: staff.id, expiresAt: ago(-2) },
    ]);
    const result = await purgeExpiredAuthRecords(t.db);
    expect(result).toEqual({ sessions: 3, otpCodes: 1, actionTokens: 1 });
    const left = (await t.db.select().from(sessions)).map((s) => s.tokenHash).sort();
    expect(left).toContain('recently-revoked');
    expect(left).not.toContain('old-expired');
    expect(await t.db.select().from(otpCodes)).toHaveLength(1);
    expect(await t.db.select().from(actionTokens)).toHaveLength(1);
  });
});
