import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { DEFAULT_SETTINGS } from '@ias/shared';
import { setupTestApp, type TestContext } from '../../test/helpers';
import { verifyPassword } from '../lib/password';
import { businessSettings, customers, estimates, invoices, jobs, memberships, payments, staffUsers } from './schema';
import { DEMO_OWNER_EMAIL, DEMO_PASSWORD, seed } from './seed';

let t: TestContext;
beforeAll(async () => {
  t = await setupTestApp();
});
beforeEach(async () => t.reset());
afterAll(async () => t.close());

const count = async (table: typeof customers | typeof staffUsers) =>
  Number((await t.db.select({ n: sql<number>`count(*)` }).from(table))[0]!.n);

describe('seed', () => {
  it('saves default settings once and keeps owner edits', async () => {
    const first = await seed(t.db, { demo: false });
    expect(first).toMatchObject({ settingsCreated: true, demo: 'not_requested' });
    await t.db.update(businessSettings).set({ values: { ...DEFAULT_SETTINGS, diagnosticFeeCents: 1 } });
    const second = await seed(t.db, { demo: false });
    expect(second.settingsCreated).toBe(false);
    expect((await t.db.select().from(businessSettings))[0]!.values.diagnosticFeeCents).toBe(1);
    expect(await count(staffUsers)).toBe(0);
  });

  it('creates realistic demo data once, with working demo passwords', async () => {
    const now = new Date('2026-12-02T16:00:00Z'); // Wednesday 11 AM in Miami
    const result = await seed(t.db, { demo: true, now });
    expect(result.demo).toBe('created');
    expect(result.credentials.map((c) => c.role)).toEqual(['owner', 'dispatcher', 'technician', 'technician']);

    expect(await count(customers)).toBe(14);
    expect((await t.db.select().from(customers).where(eq(customers.type, 'commercial'))).length).toBe(2);
    const statuses = (await t.db.select({ s: jobs.status }).from(jobs)).map((r) => r.s);
    for (const s of ['completed', 'scheduled', 'canceled', 'in_progress'] as const) expect(statuses).toContain(s);
    expect((await t.db.select({ s: estimates.status }).from(estimates)).map((r) => r.s).sort()).toEqual(['draft', 'sent']);
    const inv = await t.db.select().from(invoices);
    expect(inv.map((i) => i.status).sort()).toEqual(['open', 'paid']);
    const paid = inv.find((i) => i.status === 'paid')!;
    const [payment] = await t.db.select().from(payments);
    expect(payment!.amountCents).toBe(paid.totalCents);
    expect(paid.totalCents).toBeGreaterThan(0);
    expect((await t.db.select({ p: memberships.plan }).from(memberships)).map((m) => m.p).sort()).toEqual(['deep_freeze', 'glacier']);

    const [owner] = await t.db.select().from(staffUsers).where(eq(staffUsers.email, DEMO_OWNER_EMAIL));
    expect(await verifyPassword(owner!.passwordHash, DEMO_PASSWORD)).toBe(true);

    const again = await seed(t.db, { demo: true, now });
    expect(again.demo).toBe('already_present');
    expect(await count(customers)).toBe(14);
    expect(await count(staffUsers)).toBe(4);
  });

  it('refuses demo data in production', async () => {
    await expect(seed(t.db, { demo: true, nodeEnv: 'production' })).rejects.toThrow(/refusing/);
    expect(await count(staffUsers)).toBe(0);
  });
});
