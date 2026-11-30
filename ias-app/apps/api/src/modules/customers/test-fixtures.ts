/**
 * Test-only helpers: insert rows owned by other modules (jobs, findings,
 * photos, estimates, invoices, payments, memberships) so the customer
 * screens and history can be tested without those modules' routes.
 */
import type { Database } from '../../db/client';
import {
  attachments,
  equipment,
  estimates,
  findings,
  invoices,
  jobs,
  memberships,
  payments,
  serviceRequests,
} from '../../db/schema';

let seq = 0;

export async function insertEquipment(
  db: Database,
  propertyId: string,
  values: Partial<typeof equipment.$inferInsert> = {},
) {
  const [row] = await db
    .insert(equipment)
    .values({ propertyId, type: 'split_system', name: 'Main AC', brand: 'Carrier', ...values })
    .returning();
  return row!;
}

export async function insertJob(
  db: Database,
  customerId: string,
  propertyId: string,
  values: Partial<typeof jobs.$inferInsert> = {},
) {
  const [row] = await db
    .insert(jobs)
    .values({
      customerId,
      propertyId,
      type: 'service_call',
      status: 'completed',
      summary: 'No cooling',
      workSummary: 'Replaced capacitor',
      internalNotes: 'INTERNAL: gate code 1234',
      completedAt: new Date(),
      ...values,
    })
    .returning();
  return row!;
}

export async function insertFinding(
  db: Database,
  jobId: string,
  values: Partial<typeof findings.$inferInsert> = {},
) {
  const [row] = await db
    .insert(findings)
    .values({
      jobId,
      overall: 'attention',
      checklist: [{ item: 'Capacitor', result: 'repair', note: 'Bulging' }],
      readings: { suction_psi: 118 },
      notes: 'Recommend replacement',
      ...values,
    })
    .returning();
  return row!;
}

export async function insertAttachment(
  db: Database,
  values: Pick<typeof attachments.$inferInsert, 'ownerType' | 'ownerId'> &
    Partial<typeof attachments.$inferInsert>,
) {
  seq += 1;
  const [row] = await db
    .insert(attachments)
    .values({
      storageKey: `test/${Date.now()}-${seq}.jpg`,
      contentType: 'image/jpeg',
      byteSize: 1234,
      sha256: 'abc',
      ...values,
    })
    .returning();
  return row!;
}

export async function insertEstimate(
  db: Database,
  customerId: string,
  propertyId: string,
  values: Partial<typeof estimates.$inferInsert> = {},
) {
  const [row] = await db
    .insert(estimates)
    .values({
      customerId,
      propertyId,
      title: 'Replace condenser fan motor',
      status: 'sent',
      sentAt: new Date(),
      ...values,
    })
    .returning();
  return row!;
}

export async function insertInvoice(
  db: Database,
  customerId: string,
  values: Partial<typeof invoices.$inferInsert> = {},
) {
  const [row] = await db
    .insert(invoices)
    .values({
      customerId,
      status: 'open',
      issuedAt: new Date(),
      totalCents: 25000,
      amountPaidCents: 0,
      costCents: 9000,
      internalNotes: 'INTERNAL',
      ...values,
    })
    .returning();
  return row!;
}

export async function insertPayment(
  db: Database,
  customerId: string,
  values: Partial<typeof payments.$inferInsert> = {},
) {
  const [row] = await db
    .insert(payments)
    .values({
      customerId,
      method: 'card',
      status: 'succeeded',
      amountCents: 10000,
      receivedAt: new Date(),
      ...values,
    })
    .returning();
  return row!;
}

export async function insertMembership(
  db: Database,
  customerId: string,
  values: Partial<typeof memberships.$inferInsert> = {},
) {
  const [row] = await db
    .insert(memberships)
    .values({
      customerId,
      plan: 'deep_freeze',
      status: 'active',
      priceCents: 4900,
      visitsPerYear: 2,
      startedAt: new Date(),
      ...values,
    })
    .returning();
  return row!;
}

export async function insertServiceRequest(
  db: Database,
  customerId: string,
  values: Partial<typeof serviceRequests.$inferInsert> = {},
) {
  const [row] = await db
    .insert(serviceRequests)
    .values({ customerId, kind: 'repair', description: 'AC blowing warm air', ...values })
    .returning();
  return row!;
}
