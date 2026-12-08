/**
 * Rate-limited responses must be real 429s. @fastify/rate-limit *throws* what its
 * errorResponseBuilder returns; a plain object used to come out as HTTP 200 with
 * the 429 inside, and the apps read it as data (release QA, December 2026).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestContext } from '../../test/helpers';
import { ROUTE_LIMITS } from './rate-limit';

let t: TestContext;
beforeAll(async () => {
  t = await setupTestApp();
});
beforeEach(async () => t.reset());
afterAll(async () => t.close());

describe('rate-limited responses', () => {
  it('answer HTTP 429 with the API error body and Retry-After, not a 200 that carries a 429 inside', async () => {
    const owner = await t.staff('owner');
    const url = '/api/v1/team/pricebook/export.csv';
    const get = (headers: Record<string, string> = {}) =>
      t.app.inject({ method: 'GET', url, headers: { ...owner.headers, ...headers } });

    for (let i = 0; i < ROUTE_LIMITS.export.max; i++) expect((await get()).statusCode).toBe(200);

    const limited = await get();
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['content-type']).toContain('application/json');
    expect(limited.headers['retry-after']).toBeDefined();
    expect(limited.json()).toMatchObject({
      error: { code: 'rate_limited', message: 'Too many requests. Please wait a moment and try again.' },
    });
    expect(limited.json()).not.toHaveProperty('statusCode');

    // The message follows the caller's language like every other error.
    const spanish = await get({ 'accept-language': 'es' });
    expect(spanish.statusCode).toBe(429);
    expect(spanish.json().error.code).toBe('rate_limited');
    expect(spanish.json().error.message).not.toBe('Too many requests. Please wait a moment and try again.');
  });
});
