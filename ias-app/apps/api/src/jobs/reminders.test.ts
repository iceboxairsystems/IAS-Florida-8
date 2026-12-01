import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { setupTestApp, type TestContext } from '../../test/helpers';
import { actionTokens, jobAssignments, jobs, notifications, otpCodes, pushDevices, sessions } from '../db/schema';
import { cleanupExpired } from './cleanup';
import { queueVisitReminders } from './reminders';

let t: TestContext;
beforeAll(async () => {
  t = await setupTestApp();
});
beforeEach(async () => t.reset());
afterAll(async () => t.close());

/** Tuesday Dec 1 2026, 10:00 AM in Miami. */
const MORNING = new Date('2026-12-01T15:00:00Z');

async function job(customer: { id: string; propertyId: string }, start: string, end: string, status: 'scheduled' | 'canceled' | 'en_route' = 'scheduled') {
  const [row] = await t.db
    .insert(jobs)
    .values({
      customerId: customer.id,
      propertyId: customer.propertyId,
      type: 'service_call',
      status,
      summary: 'No cooling upstairs',
      scheduledStart: new Date(start),
      scheduledEnd: new Date(end),
    })
    .returning();
  return row!;
}

describe('visit reminders', () => {
  it('queues one reminder for each visit scheduled tomorrow, in the customer language', async () => {
    const es = await t.customer({ smsConsent: true, language: 'es', firstName: 'María', displayName: 'María Pérez' });
    const en = await t.customer({ smsConsent: true, language: 'en', firstName: 'John' });
    const tech = await t.staff('technician', { name: 'Carlos Ruiz' });
    const j1 = await job(es, '2026-12-02T13:00:00Z', '2026-12-02T15:00:00Z'); // Wed 8–10 AM
    await t.db.insert(jobAssignments).values({ jobId: j1.id, staffUserId: tech.id, isLead: true });
    await job(en, '2026-12-03T04:30:00Z', '2026-12-03T05:00:00Z'); // Wed 11:30 PM local: still tomorrow
    await job(en, '2026-12-03T05:30:00Z', '2026-12-03T06:00:00Z'); // Thu 00:30 local: not tomorrow
    await job(en, '2026-12-02T16:00:00Z', '2026-12-02T18:00:00Z', 'canceled');
    await job(en, '2026-12-01T18:00:00Z', '2026-12-01T20:00:00Z'); // today

    expect(await queueVisitReminders(t.db, { now: MORNING })).toBe(2);
    const rows = await t.db.select().from(notifications).where(eq(notifications.key, 'visit_reminder'));
    expect(rows).toHaveLength(4);
    const sms = rows.find((r) => r.customerId === es.id && r.channel === 'sms')!;
    expect(sms.body).toMatch(
      new RegExp(
        `^IAS Florida: Recordatorio: tu visita J-${j1.number} es mañana, miércoles, 2 de diciembre, 8:00 a\\.m\\. - 10:00 a\\.m\\., en \\d+ Ocean Dr, Miami\\. ¿Necesitas cambiarla\\? Llama al \\(786\\) 372-7744\\. Responde STOP para no recibir mensajes\\.$`,
      ),
    );
    const email = rows.find((r) => r.customerId === es.id && r.channel === 'email')!;
    expect(email.body).toContain('Técnico: Carlos');
    expect(email.body).toContain('Servicio: No cooling upstairs');
    expect(email.relatedEntityId).toBe(j1.id);

    // Hourly runs don't repeat it.
    expect(await queueVisitReminders(t.db, { now: new Date(MORNING.getTime() + 3600_000) })).toBe(0);
    expect(await t.db.select().from(notifications)).toHaveLength(4);
  });

  it('sends a new reminder when the visit moves to another day', async () => {
    const c = await t.customer({ smsConsent: true });
    const j = await job(c, '2026-12-02T13:00:00Z', '2026-12-02T15:00:00Z');
    await queueVisitReminders(t.db, { now: MORNING });
    await t.db
      .update(jobs)
      .set({ scheduledStart: new Date('2026-12-03T13:00:00Z'), scheduledEnd: new Date('2026-12-03T15:00:00Z') })
      .where(eq(jobs.id, j.id));
    expect(await queueVisitReminders(t.db, { now: new Date('2026-12-02T15:00:00Z') })).toBe(1);
  });

  it('only queues during reminder hours', async () => {
    const c = await t.customer({ smsConsent: true });
    await job(c, '2026-12-02T13:00:00Z', '2026-12-02T15:00:00Z');
    expect(await queueVisitReminders(t.db, { now: new Date('2026-12-01T12:00:00Z') })).toBe(0); // 7 AM
    expect(await queueVisitReminders(t.db, { now: new Date('2026-12-02T01:30:00Z') })).toBe(0); // 8:30 PM
    expect(await t.db.select().from(notifications)).toHaveLength(0);
  });
});

describe('cleanup', () => {
  it('purges expired sign-in records (security module rules) and stale push devices', async () => {
    const now = new Date('2026-12-01T09:00:00Z');
    const day = 24 * 3600_000;
    const ago = (days: number) => new Date(now.getTime() - days * day);
    const staff = await t.staff('owner'); // one live session
    await t.db.insert(sessions).values([
      { tokenHash: 'expired-long-ago', subjectType: 'staff', subjectId: staff.id, expiresAt: ago(31), lastSeenAt: ago(31) },
      { tokenHash: 'revoked-yesterday', subjectType: 'staff', subjectId: staff.id, expiresAt: new Date(now.getTime() + day), revokedAt: ago(1) },
    ]);
    await t.db.insert(otpCodes).values([
      { purpose: 'portal_login', destination: '+13055550100', codeHash: 'old', expiresAt: ago(2), createdAt: ago(2) },
      { purpose: 'portal_login', destination: '+13055550100', codeHash: 'new', expiresAt: new Date(now.getTime() + 600_000), createdAt: now },
    ]);
    await t.db.insert(actionTokens).values({ tokenHash: 'x', purpose: 'staff_invite', staffUserId: staff.id, expiresAt: ago(40) });
    await t.db.insert(pushDevices).values([
      { subjectType: 'staff', subjectId: staff.id, platform: 'ios', token: 'e'.repeat(64), lastSeenAt: ago(300) },
      { subjectType: 'staff', subjectId: staff.id, platform: 'ios', token: 'f'.repeat(64), lastSeenAt: ago(3) },
    ]);

    expect(await cleanupExpired(t.db, now)).toEqual({ sessions: 1, otpCodes: 1, actionTokens: 1, pushDevices: 1 });
    expect((await t.db.select().from(sessions)).map((s) => s.tokenHash)).toContain('revoked-yesterday');
    expect(await t.db.select().from(sessions)).toHaveLength(2);
    expect((await t.db.select().from(otpCodes)).map((o) => o.codeHash)).toEqual(['new']);
    expect((await t.db.select().from(pushDevices)).map((d) => d.token)).toEqual(['f'.repeat(64)]);
  });
});
