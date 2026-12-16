/**
 * Fixtures for the jobs and dashboard tests (not a test file itself).
 */
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { vi } from 'vitest';
import { DEFAULT_SETTINGS, toLocal } from '@ias/shared';
import { addDays, localMidnight } from './time';
import type { Database } from '../../db/client';
import { equipment, jobAssignments, jobs } from '../../db/schema';

export type JobInsert = typeof jobs.$inferInsert;

/** Inserts a job directly (fast setup for tests that aren't about creating jobs). */
export async function seedJob(
  db: Database,
  customer: { id: string; propertyId: string },
  values: Partial<JobInsert> = {},
  technicianIds: string[] = [],
) {
  const [job] = await db
    .insert(jobs)
    .values({
      type: 'service_call',
      summary: 'No cooling upstairs',
      customerId: customer.id,
      propertyId: customer.propertyId,
      ...values,
    })
    .returning();
  if (!job) throw new Error('seedJob failed');
  for (const [i, staffUserId] of technicianIds.entries()) {
    await db.insert(jobAssignments).values({ jobId: job.id, staffUserId, isLead: i === 0 });
  }
  return job;
}

/** A scheduled job with a window starting at `start` (ISO) lasting `hours`. */
export async function seedScheduledJob(
  db: Database,
  customer: { id: string; propertyId: string },
  start: string,
  technicianIds: string[] = [],
  extra: Partial<JobInsert> = {},
  hours = 2,
) {
  const s = new Date(start);
  return seedJob(
    db,
    customer,
    {
      status: 'scheduled',
      scheduledStart: s,
      scheduledEnd: new Date(s.getTime() + hours * 3600_000),
      ...extra,
    },
    technicianIds,
  );
}

export async function seedEquipment(
  db: Database,
  propertyId: string,
  values: Partial<typeof equipment.$inferInsert> = {},
) {
  const [row] = await db
    .insert(equipment)
    .values({ propertyId, type: 'split_system', name: 'Upstairs AC', brand: 'Carrier', ...values })
    .returning();
  if (!row) throw new Error('seedEquipment failed');
  return row;
}

/**
 * An instant on Miami's local date `daysFromToday` days from now, `minutes` past
 * local midnight (ISO). "On my way" and "Start" only work on the day of the
 * visit, so tests that walk the workflow book the job for today.
 */
export function localDayInstant(daysFromToday: number, minutes: number): string {
  const timeZone = DEFAULT_SETTINGS.timezone;
  const date = addDays(toLocal(new Date(), timeZone).date, daysFromToday);
  return new Date(localMidnight(date, timeZone).getTime() + minutes * 60_000).toISOString();
}

/** Freezes `Date` (only) at `iso`. Use past dates: sessions created in real time must not look idle. */
export function freezeTime(iso: string): void {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(iso));
}

/** A JPEG that carries EXIF (camera make, GPS position) and an orientation flag. */
export async function jpegWithExif(width = 400, height = 200, orientation = 6): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: '#336699' } })
    .jpeg()
    .withMetadata({ orientation })
    .withExifMerge({
      IFD0: { Make: 'SecretCam', Model: 'Phone 15' },
      IFD3: {
        GPSLatitudeRef: 'N',
        GPSLatitude: '25/1 46/1 0/1',
        GPSLongitudeRef: 'W',
        GPSLongitude: '80/1 11/1 0/1',
      },
    })
    .toBuffer();
}

export async function pngImage(width = 300, height = 300): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 0.5 } },
  })
    .png()
    .toBuffer();
}

export type FormPart =
  | { name: string; value: string }
  | { name: string; filename: string; contentType: string; data: Buffer };

/** Builds a multipart/form-data body for app.inject. */
export function multipart(parts: FormPart[]): { payload: Buffer; headers: Record<string, string> } {
  const boundary = `----ias${randomUUID().replace(/-/g, '')}`;
  const chunks: Buffer[] = [];
  for (const part of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\n`));
    if ('value' in part) {
      chunks.push(
        Buffer.from(`Content-Disposition: form-data; name="${part.name}"\r\n\r\n${part.value}\r\n`),
      );
    } else {
      chunks.push(
        Buffer.from(
          `Content-Disposition: form-data; name="${part.name}"; filename="${part.filename}"\r\nContent-Type: ${part.contentType}\r\n\r\n`,
        ),
      );
      chunks.push(part.data, Buffer.from('\r\n'));
    }
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    payload: Buffer.concat(chunks),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
}
