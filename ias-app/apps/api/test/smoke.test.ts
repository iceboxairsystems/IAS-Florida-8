import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestContext } from './helpers';

let t: TestContext;
beforeAll(async () => {
  t = await setupTestApp();
});
beforeEach(async () => t.reset());
afterAll(async () => t.close());

describe('app skeleton', () => {
  it('answers health checks', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
  });

  it('returns JSON 404s with a request id', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/v1/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('not_found');
    expect(res.json().error.requestId).toBeTruthy();
  });

  it('sets security headers', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/health' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
  });

  it('resolves a bearer session for staff', async () => {
    const owner = await t.staff('owner');
    expect(owner.token.length).toBeGreaterThan(30);
  });

  it('refuses to modify a signed estimate at the database level', async () => {
    const { id: customerId, propertyId } = await t.customer();
    const { estimates } = await import('../src/db/schema');
    const { eq } = await import('drizzle-orm');
    const [est] = await t.db
      .insert(estimates)
      .values({ customerId, propertyId, title: 'Replace capacitor', locked: true, snapshot: { a: 1 }, snapshotSha256: 'x' })
      .returning();
    await expect(t.db.update(estimates).set({ title: 'changed' }).where(eq(estimates.id, est!.id))).rejects.toThrow();
  });
});
