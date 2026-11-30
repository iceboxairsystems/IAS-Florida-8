/**
 * Day-before visit reminders (worker task, hourly).
 *
 * Between 9 AM and 8 PM local time, queues `visit_reminder` for every job
 * still `scheduled` for tomorrow (local calendar day). The dedupe key
 * "visit_reminder:<jobId>:<date>" makes the hourly runs idempotent; a job
 * moved to another day gets a new reminder for its new date.
 */
import { and, asc, eq, gte, inArray, lt } from 'drizzle-orm';
import { toLocal, type Language } from '@ias/shared';
import type { DbOrTx } from '../db/client';
import { customers, jobAssignments, jobs, properties, staffUsers } from '../db/schema';
import { getSettings } from '../lib/settings';
import { formatVisitTimes } from '../modules/jobs/time';
import { queueNotification } from '../modules/notifications/service';
import { addDaysToDate, localDayRange } from '../modules/notifications/time';

/** Local hours during which reminders are queued (texts outside them would wait for quiet hours anyway). */
export const REMINDER_HOURS = { from: 9 * 60, until: 20 * 60 } as const;

export interface ReminderOptions {
  now?: Date;
}

export async function queueVisitReminders(db: DbOrTx, options: ReminderOptions = {}): Promise<number> {
  const now = options.now ?? new Date();
  const { timezone } = await getSettings(db);
  const local = toLocal(now, timezone);
  if (local.minutes < REMINDER_HOURS.from || local.minutes >= REMINDER_HOURS.until) return 0;

  const tomorrow = addDaysToDate(local.date, 1);
  const { start, end } = localDayRange(tomorrow, timezone);
  const rows = await db
    .select({ job: jobs, customer: customers, property: properties })
    .from(jobs)
    .innerJoin(customers, eq(customers.id, jobs.customerId))
    .innerJoin(properties, eq(properties.id, jobs.propertyId))
    .where(and(eq(jobs.status, 'scheduled'), gte(jobs.scheduledStart, start), lt(jobs.scheduledStart, end)))
    .orderBy(asc(jobs.scheduledStart));
  if (rows.length === 0) return 0;

  const techs = await db
    .select({ jobId: jobAssignments.jobId, name: staffUsers.name, isLead: jobAssignments.isLead })
    .from(jobAssignments)
    .innerJoin(staffUsers, eq(staffUsers.id, jobAssignments.staffUserId))
    .where(
      inArray(
        jobAssignments.jobId,
        rows.map((r) => r.job.id),
      ),
    )
    .orderBy(asc(jobAssignments.assignedAt));
  const techByJob = new Map<string, string>();
  for (const t of techs) {
    if (!techByJob.has(t.jobId) || t.isLead) techByJob.set(t.jobId, t.name.split(' ')[0] ?? t.name);
  }

  let queued = 0;
  for (const { job, customer, property } of rows) {
    const language: Language = customer.language;
    // Same variables (and formatting) the jobs module uses for job_scheduled.
    const times = formatVisitTimes(job.scheduledStart!, job.scheduledEnd, language, timezone);
    const result = await queueNotification(db, {
      key: 'visit_reminder',
      customerId: customer.id,
      vars: {
        customerName: customer.firstName ?? customer.displayName,
        jobNumber: `J-${job.number}`,
        summary: job.summary,
        address: [property.line1, property.line2, property.city].filter(Boolean).join(', '),
        date: times.date,
        time: times.time,
        window: times.window,
        technicianName: techByJob.get(job.id) ?? '',
      },
      dedupeKey: `visit_reminder:${job.id}:${tomorrow}`,
      related: { type: 'job', id: job.id },
    });
    if (result.queued > 0) queued += 1;
  }
  return queued;
}
