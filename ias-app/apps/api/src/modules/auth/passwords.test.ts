import type * as NotificationsServiceModule from '../notifications/service';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotifyInput } from '../notifications/service';
import { actionTokens, auditLog, staffUsers } from '../../db/schema';
import { sha256Hex } from '../../lib/crypto';
import { setupTestApp, type TestContext } from '../../../test/helpers';
import { client, errorShape, staffRow, staffWithPassword, STRONG_PASSWORD } from './test-support';

const outbox = vi.hoisted(() => [] as NotifyInput[]);
vi.mock('../notifications/service', async (importOriginal) => ({
  ...(await importOriginal<typeof NotificationsServiceModule>()),
  notify: vi.fn(async (_db: unknown, input: NotifyInput) => {
    outbox.push(input);
  }),
}));

let t: TestContext;
beforeAll(async () => {
  process.env.AUTH_RESPONSE_FLOOR_MS = '0';
  t = await setupTestApp();
});
beforeEach(async () => {
  outbox.length = 0;
  await t.reset();
});
afterAll(async () => t.close());

const ACCEPT = '/api/v1/auth/staff/accept-invite';
const FORGOT = '/api/v1/auth/staff/forgot-password';
const RESET = '/api/v1/auth/staff/reset-password';
const LOGIN = '/api/v1/auth/staff/login';

function tokenFrom(input: NotifyInput | undefined): string {
  const link = String(input?.vars.link ?? '');
  const match = /#token=([A-Za-z0-9_-]+)$/.exec(link);
  if (!match) throw new Error(`no token in ${link}`);
  return match[1]!;
}

async function inviteTechnician(
  name = 'Luis Ortega',
  email = 'luis@iasflorida.com',
  role = 'technician',
) {
  const owner = await t.staff('owner');
  const res = await client(t).post(
    '/api/v1/team/staff',
    { name, email, role },
    { authorization: `Bearer ${owner.token}` },
  );
  expect(res.statusCode).toBe(201);
  const invite = outbox.find((m) => m.key === 'staff_invite');
  return { id: res.json().id as string, token: tokenFrom(invite), invite: invite!, owner };
}

describe('staff invites', () => {
  it('emails a single-use link to the team app and stores only its hash', async () => {
    const { id, token, invite } = await inviteTechnician();
    expect(invite).toMatchObject({
      key: 'staff_invite',
      to: { email: 'luis@iasflorida.com', language: 'en' },
      channels: ['email'],
    });
    expect(String(invite.vars.link)).toBe(
      `${t.config.PUBLIC_TEAM_APP_URL}/accept-invite#token=${token}`,
    );
    expect(invite.vars).toMatchObject({
      staffName: 'Luis Ortega',
      role: 'Technician',
      expiresText: '72 hours',
    });
    expect(invite.vars.inviterName).toMatch(/^Test owner/);
    const rows = await t.db.select().from(actionTokens).where(eq(actionTokens.staffUserId, id));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).toBe(sha256Hex(token));
    expect(JSON.stringify(rows)).not.toContain(token);
    const hours = (rows[0]!.expiresAt.getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(71.9);
    expect(hours).toBeLessThanOrEqual(72);
  });

  it('sets the password, signs the technician in, and cannot be used twice', async () => {
    const { id, token } = await inviteTechnician();
    const web = client(t);
    const weak = await web.post(ACCEPT, { token, password: 'Password2024!' });
    expect(weak.statusCode).toBe(400);
    expect(weak.json().error.fields.password[0]).toMatch(/common/);
    const personal = await web.post(ACCEPT, { token, password: 'luis ortega rules 2026' });
    expect(personal.statusCode).toBe(400);
    // Rejected passwords don't burn the link.
    const res = await web.post(ACCEPT, { token, password: STRONG_PASSWORD });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ next: 'done', who: { id, role: 'technician' } });
    expect((await web.get('/api/v1/team/me')).statusCode).toBe(200);
    const row = await staffRow(t, id);
    expect(row.passwordHash).toMatch(/^\$argon2id\$/);
    expect(row.passwordChangedAt).not.toBeNull();

    const again = await client(t).post(ACCEPT, { token, password: 'another long passphrase' });
    expect(again.statusCode).toBe(400);
    expect(
      (await client(t).post(LOGIN, { email: 'luis@iasflorida.com', password: STRONG_PASSWORD }))
        .statusCode,
    ).toBe(200);
    const audits = await t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'auth.invite_accepted'));
    expect(audits).toHaveLength(1);
  });

  it('sends owner and dispatcher straight to two-step setup', async () => {
    const { token } = await inviteTechnician('Ana Ruiz', 'ana@iasflorida.com', 'dispatcher');
    const res = await client(t).post(ACCEPT, { token, password: STRONG_PASSWORD });
    expect(res.statusCode).toBe(200);
    expect(res.json().next).toBe('mfa_setup');
  });

  it('refuses expired, unknown, malformed and reset-purpose tokens', async () => {
    const { id, token } = await inviteTechnician();
    expect(
      (await client(t).post(ACCEPT, { token: 'A'.repeat(43), password: STRONG_PASSWORD }))
        .statusCode,
    ).toBe(400);
    expect(
      (await client(t).post(ACCEPT, { token: 'short', password: STRONG_PASSWORD })).statusCode,
    ).toBe(400);
    expect((await client(t).post(RESET, { token, password: STRONG_PASSWORD })).statusCode).toBe(
      400,
    );
    await t.db
      .update(actionTokens)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(actionTokens.staffUserId, id));
    const expired = await client(t).post(ACCEPT, { token, password: STRONG_PASSWORD });
    expect(expired.statusCode).toBe(400);
    expect(expired.json().error.message).toMatch(/expired/);
  });

  it('stops working when the person is deactivated, and resending replaces the old link', async () => {
    const { id, token, owner } = await inviteTechnician();
    outbox.length = 0;
    const resend = await client(t).post(
      `/api/v1/team/staff/${id}/resend-invite`,
      {},
      { authorization: `Bearer ${owner.token}` },
    );
    expect(resend.statusCode).toBe(200);
    const newToken = tokenFrom(outbox.find((m) => m.key === 'staff_invite'));
    expect(newToken).not.toBe(token);
    expect((await client(t).post(ACCEPT, { token, password: STRONG_PASSWORD })).statusCode).toBe(
      400,
    );

    await t.db.update(staffUsers).set({ active: false }).where(eq(staffUsers.id, id));
    expect(
      (await client(t).post(ACCEPT, { token: newToken, password: STRONG_PASSWORD })).statusCode,
    ).toBe(400);
  });

  it('lets only one of two parallel requests use the link', async () => {
    const { token } = await inviteTechnician();
    const results = await Promise.all([
      client(t).post(ACCEPT, { token, password: STRONG_PASSWORD }),
      client(t).post(ACCEPT, { token, password: 'another long passphrase' }),
    ]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 400]);
  });
});

describe('forgot / reset password', () => {
  it('always answers 202 the same way, and only emails real active accounts', async () => {
    const tech = await staffWithPassword(t, 'technician', { language: 'es' });
    const inactive = await staffWithPassword(t, 'technician', { active: false });
    const real = await client(t).post(FORGOT, { email: tech.email });
    const unknown = await client(t).post(FORGOT, { email: 'nobody@iasflorida.com' });
    const off = await client(t).post(FORGOT, { email: inactive.email });
    expect(real.statusCode).toBe(202);
    expect(real.json()).toEqual({ ok: true });
    expect(unknown.body).toBe(real.body);
    expect(off.body).toBe(real.body);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({
      key: 'staff_password_reset',
      to: { email: tech.email, language: 'es' },
      channels: ['email'],
    });
    expect(String(outbox[0]!.vars.link)).toMatch(
      new RegExp(`^${t.config.PUBLIC_TEAM_APP_URL}/reset-password#token=`),
    );
    const [row] = await t.db
      .select()
      .from(actionTokens)
      .where(eq(actionTokens.staffUserId, tech.id));
    const minutes = (row!.expiresAt.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(59);
    expect(minutes).toBeLessThanOrEqual(60);
  });

  it('sends at most 3 reset emails per hour per account, still answering 202', async () => {
    const tech = await staffWithPassword(t, 'technician');
    for (let i = 0; i < 5; i++) {
      const res = await client(t).post(FORGOT, { email: tech.email });
      expect(res.statusCode).toBe(202);
    }
    expect(outbox).toHaveLength(3);
    // Only the newest link works.
    const tokens = outbox.map(tokenFrom);
    expect(
      (await client(t).post(RESET, { token: tokens[0]!, password: 'brand new passphrase' }))
        .statusCode,
    ).toBe(400);
    expect(
      (await client(t).post(RESET, { token: tokens[2]!, password: 'brand new passphrase' }))
        .statusCode,
    ).toBe(200);
  });

  it('resets the password, unlocks the account and signs out every session', async () => {
    const tech = await staffWithPassword(t, 'technician');
    const phone = client(t, { platform: 'ios' });
    await phone.post(LOGIN, { email: tech.email, password: tech.password });
    await t.db
      .update(staffUsers)
      .set({ failedLoginCount: 5, lockedUntil: new Date(Date.now() + 10 * 60_000) })
      .where(eq(staffUsers.id, tech.id));

    await client(t).post(FORGOT, { email: tech.email });
    const token = tokenFrom(outbox[0]);
    const weak = await client(t).post(RESET, { token, password: 'qwertyuiop123' });
    expect(weak.statusCode).toBe(400);
    const res = await client(t).post(RESET, { token, password: 'sunrise over biscayne bay' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    expect(res.cookies).toHaveLength(0); // no automatic sign-in

    expect((await phone.get('/api/v1/auth/me')).statusCode).toBe(401);
    expect(await staffRow(t, tech.id)).toMatchObject({ failedLoginCount: 0, lockedUntil: null });
    expect(
      (await client(t).post(LOGIN, { email: tech.email, password: tech.password })).statusCode,
    ).toBe(401);
    expect(
      (await client(t).post(LOGIN, { email: tech.email, password: 'sunrise over biscayne bay' }))
        .statusCode,
    ).toBe(200);
    expect(
      (await client(t).post(RESET, { token, password: 'yet another passphrase' })).statusCode,
    ).toBe(400);
    const audits = await t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'auth.password_reset'));
    expect(audits[0]).toMatchObject({ actorType: 'staff', actorId: tech.id });
    expect(JSON.stringify(await t.db.select().from(auditLog))).not.toContain(token);
  });

  it('does not skip two-step verification after a reset', async () => {
    const owner = await staffWithPassword(t, 'owner', { totpEnabled: true, totpSecretEnc: 'x' });
    await client(t).post(FORGOT, { email: owner.email });
    await client(t).post(RESET, {
      token: tokenFrom(outbox[0]),
      password: 'sunrise over biscayne bay',
    });
    const res = await client(t).post(LOGIN, {
      email: owner.email,
      password: 'sunrise over biscayne bay',
    });
    expect(res.json().next).toBe('mfa_verify');
  });

  it('validates input', async () => {
    expect(errorShape(await client(t).post(FORGOT, { email: 'nope' }))).toMatchObject({
      status: 400,
    });
    expect(
      (await client(t).post(RESET, { token: 'x'.repeat(43), password: 'short' })).statusCode,
    ).toBe(400);
  });
});
