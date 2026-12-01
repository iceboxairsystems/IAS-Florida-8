import type * as NotificationsServiceModule from '../notifications/service';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotifyInput } from '../notifications/service';
import { actionTokens, auditLog, sessions, staffUsers } from '../../db/schema';
import { setupTestApp, type TestActor, type TestContext } from '../../../test/helpers';
import {
  client,
  codeForStep,
  currentStep,
  staffRow,
  staffWithPassword,
  STRONG_PASSWORD,
} from '../auth/test-support';
import { updateStaff } from './service';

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

const call = (
  actor: TestActor | null,
  method: 'GET' | 'POST' | 'PATCH',
  url: string,
  payload?: unknown,
) =>
  t.app.inject({
    method,
    url: `/api/v1/team${url}`,
    headers: { 'x-requested-with': 'ias-app', ...(actor ? actor.headers : {}) },
    ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {}),
  });

const SECRET_FIELDS = [
  'passwordHash',
  'totpSecretEnc',
  'totpPendingSecretEnc',
  'recoveryCodeHashes',
  'failedLoginCount',
  'totpLastUsedStep',
];

describe('GET /team/staff', () => {
  it('shows the owner everyone, including inactive people, with account status and no secrets', async () => {
    const owner = await t.staff('owner', { name: 'Zoe Owner' });
    await t.staff('technician', {
      name: 'Ann Active',
      passwordHash: 'x',
      totpEnabled: true,
      totpSecretEnc: 'enc',
      recoveryCodeHashes: ['h'],
    });
    await t.staff('technician', { name: 'Ian Inactive', active: false });
    const res = await call(owner, 'GET', '/staff');
    expect(res.statusCode).toBe(200);
    const items = res.json().items;
    expect(items.map((i: { name: string }) => i.name)).toEqual([
      'Ann Active',
      'Zoe Owner',
      'Ian Inactive',
    ]);
    expect(items[0]).toMatchObject({
      role: 'technician',
      active: true,
      invitePending: false,
      mfaEnabled: true,
      mfaRequired: false,
    });
    expect(items[1]).toMatchObject({ role: 'owner', invitePending: true, mfaRequired: true });
    expect(items[0].email).toBeTruthy();
    for (const field of SECRET_FIELDS) expect(res.body).not.toContain(field);
  });

  it('shows the dispatcher only active staff, basic info only', async () => {
    const dispatcher = await t.staff('dispatcher');
    await t.staff('technician', { name: 'Ann Active', phone: '+13055550001' });
    await t.staff('technician', { name: 'Ian Inactive', active: false });
    const res = await call(dispatcher, 'GET', '/staff');
    expect(res.statusCode).toBe(200);
    const items = res.json().items;
    expect(items).toHaveLength(2);
    expect(items.find((i: { name: string }) => i.name === 'Ann Active')).toEqual({
      id: expect.any(String),
      name: 'Ann Active',
      role: 'technician',
      color: '#0EA5E9',
      phone: '+13055550001',
      active: true,
    });
    expect(res.body).not.toContain('email');
  });

  it('is closed to technicians (403) and anonymous callers (401)', async () => {
    const tech = await t.staff('technician');
    expect((await call(tech, 'GET', '/staff')).statusCode).toBe(403);
    expect((await call(null, 'GET', '/staff')).statusCode).toBe(401);
  });
});

describe('POST /team/staff', () => {
  it('creates a team member and emails an invite', async () => {
    const owner = await t.staff('owner');
    const res = await call(owner, 'POST', '/staff', {
      name: '  Luis Ortega ',
      email: 'Luis@IASFlorida.com',
      role: 'technician',
      phone: '305-555-0199',
      color: '#f97316',
      language: 'es',
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body).toMatchObject({
      name: 'Luis Ortega',
      email: 'luis@iasflorida.com',
      role: 'technician',
      phone: '+13055550199',
      color: '#F97316',
      language: 'es',
      invitePending: true,
      active: true,
    });
    expect(body.invitedAt).not.toBeNull();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({
      key: 'staff_invite',
      to: { email: 'luis@iasflorida.com', language: 'es' },
    });
    const audits = (await t.db.select().from(auditLog)).map((a) => a.action);
    expect(audits).toEqual(expect.arrayContaining(['staff.created', 'staff.invited']));
  });

  it('refuses duplicate emails and invalid input', async () => {
    const owner = await t.staff('owner');
    await t.staff('technician', { email: 'taken@iasflorida.com' });
    expect(
      (
        await call(owner, 'POST', '/staff', {
          name: 'Dup',
          email: 'TAKEN@iasflorida.com',
          role: 'technician',
        })
      ).statusCode,
    ).toBe(409);
    const bad = await call(owner, 'POST', '/staff', {
      name: 'X',
      email: 'nope',
      role: 'boss',
      color: 'red',
    });
    expect(bad.statusCode).toBe(400);
    expect(Object.keys(bad.json().error.fields)).toEqual(
      expect.arrayContaining(['name', 'email', 'role', 'color']),
    );
    expect(outbox).toHaveLength(0);
  });

  it('is owner only', async () => {
    const body = { name: 'New Person', email: 'new@iasflorida.com', role: 'owner' };
    expect((await call(await t.staff('dispatcher'), 'POST', '/staff', body)).statusCode).toBe(403);
    expect((await call(await t.staff('technician'), 'POST', '/staff', body)).statusCode).toBe(403);
    expect((await call(null, 'POST', '/staff', body)).statusCode).toBe(401);
    expect(
      await t.db.select().from(staffUsers).where(eq(staffUsers.email, 'new@iasflorida.com')),
    ).toHaveLength(0);
  });
});

describe('PATCH /team/staff/:id', () => {
  it('updates details and audits which fields changed', async () => {
    const owner = await t.staff('owner');
    const tech = await t.staff('technician');
    const res = await call(owner, 'PATCH', `/staff/${tech.id}`, {
      name: 'Renamed Tech',
      color: '#7dd3fc',
      phone: null,
      language: 'es',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      name: 'Renamed Tech',
      color: '#7DD3FC',
      phone: null,
      language: 'es',
    });
    const [audit] = await t.db.select().from(auditLog).where(eq(auditLog.action, 'staff.updated'));
    expect(audit!.metadata).toEqual({ fields: ['name', 'color', 'language'] });
    // The technician's session is untouched by a detail change.
    expect((await call(tech, 'GET', '/me')).statusCode).toBe(200);
  });

  it('changing a role signs the person out; a new dispatcher must set up two-step verification', async () => {
    const owner = await t.staff('owner');
    const tech = await staffWithPassword(t, 'technician');
    const phone = client(t, { platform: 'ios' });
    await phone.post('/api/v1/auth/staff/login', { email: tech.email, password: tech.password });
    const res = await call(owner, 'PATCH', `/staff/${tech.id}`, { role: 'dispatcher' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ role: 'dispatcher', mfaRequired: true });
    expect((await phone.get('/api/v1/auth/me')).statusCode).toBe(401);
    const [audit] = await t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'staff.role_changed'));
    expect(audit!.metadata).toMatchObject({ from: 'technician', to: 'dispatcher' });
    const again = await client(t).post('/api/v1/auth/staff/login', {
      email: tech.email,
      password: tech.password,
    });
    expect(again.json().next).toBe('mfa_setup');
  });

  it("doesn't let anyone change their own role or deactivate themselves", async () => {
    const owner = await t.staff('owner');
    await t.staff('owner');
    expect(
      (await call(owner, 'PATCH', `/staff/${owner.id}`, { role: 'technician' })).statusCode,
    ).toBe(403);
    expect((await call(owner, 'PATCH', `/staff/${owner.id}`, { active: false })).statusCode).toBe(
      403,
    );
    expect(
      (await call(owner, 'PATCH', `/staff/${owner.id}`, { name: 'Still Me' })).statusCode,
    ).toBe(200);
    expect((await staffRow(t, owner.id)).role).toBe('owner');
  });

  it('an owner can demote or deactivate another owner while one stays', async () => {
    const a = await t.staff('owner');
    const b = await t.staff('owner');
    const c = await t.staff('owner');
    expect((await call(a, 'PATCH', `/staff/${b.id}`, { role: 'dispatcher' })).statusCode).toBe(200);
    expect((await call(a, 'PATCH', `/staff/${c.id}`, { active: false })).statusCode).toBe(200);
  });

  it('never leaves the business without an active owner (guard under row locks)', async () => {
    const owner = await t.staff('owner');
    const dispatcher = await t.staff('dispatcher');
    const fakeRequest = { auth: null, ip: '127.0.0.1', id: 'test' } as never;
    const ctx = { db: t.db, config: t.config, request: fakeRequest };
    const actor = { id: dispatcher.id, role: 'owner' as const, name: 'x', email: 'x' };
    await expect(updateStaff(ctx, actor, owner.id, { active: false })).rejects.toMatchObject({
      statusCode: 409,
    });
    await expect(updateStaff(ctx, actor, owner.id, { role: 'technician' })).rejects.toMatchObject({
      statusCode: 409,
    });
    expect(await staffRow(t, owner.id)).toMatchObject({ role: 'owner', active: true });
    // A deactivated owner doesn't count.
    await t.staff('owner', { active: false });
    await expect(updateStaff(ctx, actor, owner.id, { active: false })).rejects.toMatchObject({
      statusCode: 409,
    });
  });

  it('two owners demoting each other at the same time leaves exactly one owner', async () => {
    const a = await t.staff('owner');
    const b = await t.staff('owner');
    const results = await Promise.all([
      call(a, 'PATCH', `/staff/${b.id}`, { role: 'technician' }),
      call(b, 'PATCH', `/staff/${a.id}`, { role: 'technician' }),
    ]);
    const statuses = results.map((r) => r.statusCode).sort();
    expect(statuses[0]).toBe(200);
    expect([401, 403, 409]).toContain(statuses[1]);
    const owners = await t.db
      .select()
      .from(staffUsers)
      .where(and(eq(staffUsers.role, 'owner'), eq(staffUsers.active, true)));
    expect(owners).toHaveLength(1);
  });

  it('deactivation signs the person out, voids their links and blocks sign-in; reactivation restores it', async () => {
    const owner = await t.staff('owner');
    const tech = await staffWithPassword(t, 'technician');
    const phone = client(t, { platform: 'android' });
    await phone.post('/api/v1/auth/staff/login', { email: tech.email, password: tech.password });
    await client(t).post('/api/v1/auth/staff/forgot-password', { email: tech.email });

    const res = await call(owner, 'PATCH', `/staff/${tech.id}`, { active: false });
    expect(res.statusCode).toBe(200);
    expect(res.json().active).toBe(false);
    expect((await phone.get('/api/v1/auth/me')).statusCode).toBe(401);
    const live = await t.db.select().from(sessions).where(eq(sessions.subjectId, tech.id));
    for (const s of live) expect(s.revokedAt).not.toBeNull();
    const links = await t.db
      .select()
      .from(actionTokens)
      .where(eq(actionTokens.staffUserId, tech.id));
    for (const l of links) expect(l.consumedAt).not.toBeNull();
    expect(
      (
        await client(t).post('/api/v1/auth/staff/login', {
          email: tech.email,
          password: tech.password,
        })
      ).statusCode,
    ).toBe(401);
    expect(
      await t.db.select().from(auditLog).where(eq(auditLog.action, 'staff.deactivated')),
    ).toHaveLength(1);

    expect((await call(owner, 'PATCH', `/staff/${tech.id}`, { active: true })).statusCode).toBe(
      200,
    );
    expect(
      (
        await client(t).post('/api/v1/auth/staff/login', {
          email: tech.email,
          password: tech.password,
        })
      ).statusCode,
    ).toBe(200);
  });

  it('validates input and ids, and 404s unknown people', async () => {
    const owner = await t.staff('owner');
    const tech = await t.staff('technician');
    expect((await call(owner, 'PATCH', `/staff/${tech.id}`, {})).statusCode).toBe(400);
    expect((await call(owner, 'PATCH', `/staff/${tech.id}`, { role: 'admin' })).statusCode).toBe(
      400,
    );
    expect(
      (await call(owner, 'PATCH', '/staff/not-a-uuid', { name: 'Valid Name' })).statusCode,
    ).toBe(400);
    expect(
      (
        await call(owner, 'PATCH', '/staff/00000000-0000-4000-8000-000000000000', {
          name: 'Valid Name',
        })
      ).statusCode,
    ).toBe(404);
  });

  it('is owner only', async () => {
    const dispatcher = await t.staff('dispatcher');
    const tech = await t.staff('technician');
    expect(
      (await call(dispatcher, 'PATCH', `/staff/${tech.id}`, { role: 'owner' })).statusCode,
    ).toBe(403);
    expect((await call(tech, 'PATCH', `/staff/${tech.id}`, { role: 'owner' })).statusCode).toBe(
      403,
    );
    expect((await staffRow(t, tech.id)).role).toBe('technician');
  });
});

describe('POST /team/staff/:id/reset-mfa', () => {
  it('turns off two-step verification for someone who lost their phone and signs them out', async () => {
    const owner = await t.staff('owner');
    const dispatcher = await staffWithPassword(t, 'dispatcher');
    const web = client(t);
    await web.post('/api/v1/auth/staff/login', {
      email: dispatcher.email,
      password: dispatcher.password,
    });
    const { secret } = (await web.post('/api/v1/auth/staff/mfa/setup')).json();
    await web.post('/api/v1/auth/staff/mfa/enable', { code: codeForStep(secret, currentStep()) });
    expect((await staffRow(t, dispatcher.id)).totpEnabled).toBe(true);

    const res = await call(owner, 'POST', `/staff/${dispatcher.id}/reset-mfa`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ mfaEnabled: false });
    expect(await staffRow(t, dispatcher.id)).toMatchObject({
      totpEnabled: false,
      totpSecretEnc: null,
      recoveryCodeHashes: null,
    });
    expect((await web.get('/api/v1/auth/me')).statusCode).toBe(401);
    const login = await client(t).post('/api/v1/auth/staff/login', {
      email: dispatcher.email,
      password: dispatcher.password,
    });
    expect(login.json().next).toBe('mfa_setup');
    const [audit] = await t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'staff.mfa_reset'));
    expect(audit).toMatchObject({ actorType: 'staff', actorId: owner.id, entityId: dispatcher.id });
  });

  it('cannot target yourself and is owner only', async () => {
    const owner = await t.staff('owner');
    const dispatcher = await t.staff('dispatcher');
    expect((await call(owner, 'POST', `/staff/${owner.id}/reset-mfa`)).statusCode).toBe(403);
    expect((await call(dispatcher, 'POST', `/staff/${owner.id}/reset-mfa`)).statusCode).toBe(403);
    expect(
      (await call(owner, 'POST', '/staff/00000000-0000-4000-8000-000000000000/reset-mfa'))
        .statusCode,
    ).toBe(404);
  });
});

describe('POST /team/staff/:id/resend-invite', () => {
  it('sends a new invite while the invite is pending, not after', async () => {
    const owner = await t.staff('owner');
    const invited = await t.staff('technician');
    const res = await call(owner, 'POST', `/staff/${invited.id}/resend-invite`);
    expect(res.statusCode).toBe(200);
    expect(outbox).toHaveLength(1);
    const accepted = await staffWithPassword(t, 'technician');
    expect((await call(owner, 'POST', `/staff/${accepted.id}/resend-invite`)).statusCode).toBe(409);
    const inactive = await t.staff('technician', { active: false });
    expect((await call(owner, 'POST', `/staff/${inactive.id}/resend-invite`)).statusCode).toBe(409);
    expect(
      (await call(await t.staff('dispatcher'), 'POST', `/staff/${invited.id}/resend-invite`))
        .statusCode,
    ).toBe(403);
  });
});

describe('GET/PATCH /team/me', () => {
  it('shows and edits your own profile', async () => {
    const tech = await t.staff('technician', { name: 'Old Name' });
    const me = await call(tech, 'GET', '/me');
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({
      id: tech.id,
      role: 'technician',
      mfaEnabled: false,
      mfaRequired: false,
    });
    expect(me.json().permissions).toContain('jobs.work');
    for (const field of SECRET_FIELDS) expect(me.body).not.toContain(field);
    const res = await call(tech, 'PATCH', '/me', {
      name: 'New Name',
      phone: '(786) 555-0100',
      language: 'es',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ name: 'New Name', phone: '+17865550100', language: 'es' });
  });

  it('ignores attempts to change your own role or status through your profile', async () => {
    const tech = await t.staff('technician');
    const res = await call(tech, 'PATCH', '/me', {
      name: 'Sneaky Tech',
      role: 'owner',
      active: true,
    });
    expect(res.statusCode).toBe(200);
    expect((await staffRow(t, tech.id)).role).toBe('technician');
  });

  it('changes the password with the current one and signs out other devices only', async () => {
    const tech = await staffWithPassword(t, 'technician');
    const laptop = client(t);
    const phone = client(t, { platform: 'ios' });
    await laptop.post('/api/v1/auth/staff/login', { email: tech.email, password: tech.password });
    await phone.post('/api/v1/auth/staff/login', { email: tech.email, password: tech.password });

    expect(
      (await laptop.patch('/api/v1/team/me', { newPassword: 'fresh coconut breeze 7' })).statusCode,
    ).toBe(400);
    const wrong = await laptop.patch('/api/v1/team/me', {
      currentPassword: 'not it at all',
      newPassword: 'fresh coconut breeze 7',
    });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error.fields.currentPassword).toBeDefined();
    const weak = await laptop.patch('/api/v1/team/me', {
      currentPassword: tech.password,
      newPassword: 'Password2024!',
    });
    expect(weak.statusCode).toBe(400);
    const same = await laptop.patch('/api/v1/team/me', {
      currentPassword: tech.password,
      newPassword: STRONG_PASSWORD,
    });
    expect(same.statusCode).toBe(400);

    const ok = await laptop.patch('/api/v1/team/me', {
      currentPassword: tech.password,
      newPassword: 'fresh coconut breeze 7',
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().passwordChangedAt).not.toBeNull();
    expect((await laptop.get('/api/v1/team/me')).statusCode).toBe(200);
    expect((await phone.get('/api/v1/team/me')).statusCode).toBe(401);
    expect(
      (
        await client(t).post('/api/v1/auth/staff/login', {
          email: tech.email,
          password: 'fresh coconut breeze 7',
        })
      ).statusCode,
    ).toBe(200);
    expect(
      await t.db.select().from(auditLog).where(eq(auditLog.action, 'auth.password_changed')),
    ).toHaveLength(1);
  });

  it('locks after 5 wrong current passwords and signs the person out', async () => {
    const tech = await staffWithPassword(t, 'technician');
    const ios = client(t, { platform: 'ios' });
    await ios.post('/api/v1/auth/staff/login', { email: tech.email, password: tech.password });
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      statuses.push(
        (
          await ios.patch('/api/v1/team/me', {
            currentPassword: `guess ${i} guess`,
            newPassword: 'fresh coconut breeze 7',
          })
        ).statusCode,
      );
    }
    expect(statuses).toEqual([400, 400, 400, 400, 429]);
    expect((await ios.get('/api/v1/team/me')).statusCode).toBe(401);
  });

  it('needs a complete sign-in', async () => {
    expect((await call(null, 'GET', '/me')).statusCode).toBe(401);
    const owner = await staffWithPassword(t, 'owner');
    const web = client(t);
    await web.post('/api/v1/auth/staff/login', { email: owner.email, password: owner.password });
    const res = await web.get('/api/v1/team/me');
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('mfa_required');
  });
});
