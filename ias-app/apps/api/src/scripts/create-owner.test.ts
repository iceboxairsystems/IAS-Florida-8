import type * as NotificationsServiceModule from '../modules/notifications/service';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotifyInput } from '../modules/notifications/service';
import { auditLog, sessions, staffUsers } from '../db/schema';
import { setupTestApp, type TestContext } from '../../test/helpers';
import { client, STRONG_PASSWORD } from '../modules/auth/test-support';
import { CliError, createFirstOwner, recoverOwner } from './create-owner';

vi.mock('../modules/notifications/service', async (importOriginal) => ({
  ...(await importOriginal<typeof NotificationsServiceModule>()),
  notify: vi.fn(async (_db: unknown, _input: NotifyInput) => undefined),
}));

let t: TestContext;
beforeAll(async () => {
  process.env.AUTH_RESPONSE_FLOOR_MS = '0';
  t = await setupTestApp();
});
beforeEach(async () => t.reset());
afterAll(async () => t.close());

const tokenOf = (link: string) => /#token=([A-Za-z0-9_-]+)$/.exec(link)![1]!;

describe('create-owner script', () => {
  it('creates the first owner with an invite link that leads to password and two-step setup', async () => {
    const result = await createFirstOwner(t.db, t.config, {
      email: ' Boss@IASFlorida.com ',
      name: 'Jorge Boss',
      language: 'es',
    });
    expect(result.link).toMatch(
      new RegExp(`^${t.config.PUBLIC_TEAM_APP_URL}/accept-invite#token=`),
    );
    const [owner] = await t.db.select().from(staffUsers).where(eq(staffUsers.id, result.staffId));
    expect(owner).toMatchObject({
      email: 'boss@iasflorida.com',
      role: 'owner',
      language: 'es',
      passwordHash: null,
      active: true,
    });
    const [audit] = await t.db.select().from(auditLog).where(eq(auditLog.action, 'staff.created'));
    expect(audit).toMatchObject({
      actorType: 'system',
      entityId: result.staffId,
      metadata: { role: 'owner', via: 'cli' },
    });

    const res = await client(t).post('/api/v1/auth/staff/accept-invite', {
      token: tokenOf(result.link),
      password: STRONG_PASSWORD,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().next).toBe('mfa_setup');
  });

  it('refuses when an owner already exists, or with bad input', async () => {
    await expect(
      createFirstOwner(t.db, t.config, { email: 'not-an-email', name: 'X' }),
    ).rejects.toBeInstanceOf(CliError);
    await t.staff('owner');
    await expect(
      createFirstOwner(t.db, t.config, { email: 'second@iasflorida.com', name: 'Second Owner' }),
    ).rejects.toThrow(/already exists/);
  });

  it('recovers a locked-out owner: two-step off, sessions ended, unlocked, reset link', async () => {
    const owner = await t.staff('owner', {
      passwordHash: 'x',
      totpEnabled: true,
      totpSecretEnc: 'enc',
      recoveryCodeHashes: ['a'],
      lockedUntil: new Date(Date.now() + 600_000),
      failedLoginCount: 5,
    });
    const result = await recoverOwner(t.db, t.config, owner.email);
    expect(result.link).toMatch(/\/reset-password#token=/);
    const [row] = await t.db.select().from(staffUsers).where(eq(staffUsers.id, owner.id));
    expect(row).toMatchObject({
      totpEnabled: false,
      totpSecretEnc: null,
      recoveryCodeHashes: null,
      lockedUntil: null,
      failedLoginCount: 0,
    });
    const live = await t.db.select().from(sessions).where(eq(sessions.subjectId, owner.id));
    for (const s of live) expect(s.revokedAt).not.toBeNull();
    const reset = await client(t).post('/api/v1/auth/staff/reset-password', {
      token: tokenOf(result.link),
      password: STRONG_PASSWORD,
    });
    expect(reset.statusCode).toBe(200);
  });

  it('only recovers active owners', async () => {
    const tech = await t.staff('technician');
    await expect(recoverOwner(t.db, t.config, tech.email)).rejects.toThrow(/No owner/);
    await expect(recoverOwner(t.db, t.config, 'ghost@iasflorida.com')).rejects.toThrow(/No owner/);
    const off = await t.staff('owner', { active: false });
    await expect(recoverOwner(t.db, t.config, off.email)).rejects.toThrow(/deactivated/);
  });
});
