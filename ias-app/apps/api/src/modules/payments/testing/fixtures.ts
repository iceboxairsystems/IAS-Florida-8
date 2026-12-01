/**
 * Test data helpers for the payments and memberships tests.
 */
import type { FastifyInstance } from 'fastify';
import type { Database } from '../../../db/client';
import { invoices, jobAssignments, jobs, savedPaymentMethods } from '../../../db/schema';
import type { Stripe } from '../../../lib/stripe';
import { signedWebhook, type FakeStripe } from './fake-stripe';

export const STRIPE_TEST_ENV = {
  STRIPE_SECRET_KEY: 'sk_test_fake',
  STRIPE_PUBLISHABLE_KEY: 'pk_test_fake',
  STRIPE_WEBHOOK_SECRET: 'whsec_test_secret',
};

export async function createInvoice(
  db: Database,
  input: {
    customerId: string;
    propertyId?: string | null;
    totalCents?: number;
    status?: (typeof invoices.$inferInsert)['status'];
    jobId?: string | null;
    membershipId?: string | null;
  },
) {
  const [row] = await db
    .insert(invoices)
    .values({
      customerId: input.customerId,
      propertyId: input.propertyId ?? null,
      jobId: input.jobId ?? null,
      membershipId: input.membershipId ?? null,
      status: input.status ?? 'open',
      issuedAt: new Date(),
      itemsCents: input.totalCents ?? 25000,
      totalCents: input.totalCents ?? 25000,
    })
    .returning();
  return row!;
}

export async function createJob(
  db: Database,
  input: {
    customerId: string;
    propertyId: string;
    technicianId?: string;
    membershipId?: string | null;
    type?: (typeof jobs.$inferInsert)['type'];
    status?: (typeof jobs.$inferInsert)['status'];
  },
) {
  const [job] = await db
    .insert(jobs)
    .values({
      customerId: input.customerId,
      propertyId: input.propertyId,
      membershipId: input.membershipId ?? null,
      type: input.type ?? 'service_call',
      status: input.status ?? 'scheduled',
      summary: 'No cooling upstairs',
    })
    .returning();
  if (input.technicianId)
    await db.insert(jobAssignments).values({ jobId: job!.id, staffUserId: input.technicianId });
  return job!;
}

/** A card or bank account saved for the customer, both in the fake Stripe and in our table. */
export async function saveMethod(
  db: Database,
  fake: FakeStripe,
  customerId: string,
  options: { type?: 'card' | 'us_bank_account'; autopay?: boolean; last4?: string } = {},
) {
  const type = options.type ?? 'card';
  const pm = fake.addPaymentMethod(type, {
    last4: options.last4 ?? (type === 'card' ? '4242' : '6789'),
  });
  const [row] = await db
    .insert(savedPaymentMethods)
    .values({
      customerId,
      stripePaymentMethodId: pm.id,
      type,
      brand: type === 'card' ? 'visa' : null,
      bankName: type === 'us_bank_account' ? 'STRIPE TEST BANK' : null,
      last4: options.last4 ?? (type === 'card' ? '4242' : '6789'),
      expMonth: type === 'card' ? 12 : null,
      expYear: type === 'card' ? 2030 : null,
      isDefault: true,
      autopayEnabled: options.autopay ?? false,
      autopayAuthorizedAt: options.autopay ? new Date() : null,
    })
    .returning();
  return row!;
}

/** Delivers a signed Stripe webhook to the app. */
export async function deliverWebhook(
  app: FastifyInstance,
  event: Stripe.Event,
  secret = STRIPE_TEST_ENV.STRIPE_WEBHOOK_SECRET,
) {
  const { payload, headers } = signedWebhook(event, secret);
  return app.inject({ method: 'POST', url: '/api/v1/webhooks/stripe', headers, payload });
}
