/**
 * API contract: business settings (owner-editable rules: fees, tax, hours...).
 * PUT /team/settings takes the complete settings object and validates every field.
 */
import { z } from 'zod';
import type { BusinessSettings, DayHours, WeeklyHours } from '../settings';

const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;
const clockSchema = z.string().regex(CLOCK, 'Use 24-hour time, e.g. 08:00');
const toMinutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));

function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function isRealDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value;
}

const dayHoursSchema: z.ZodType<DayHours> = z
  .strictObject({ open: clockSchema, close: clockSchema })
  .refine((d) => toMinutes(d.open) < toMinutes(d.close), { message: 'Closing time must be after opening time', path: ['close'] });

/** Sunday first, like Date#getDay(); null = closed that day. */
const weeklyHoursSchema: z.ZodType<WeeklyHours> = z.tuple([
  dayHoursSchema.nullable(),
  dayHoursSchema.nullable(),
  dayHoursSchema.nullable(),
  dayHoursSchema.nullable(),
  dayHoursSchema.nullable(),
  dayHoursSchema.nullable(),
  dayHoursSchema.nullable(),
]);

const centsUpTo = (maxDollars: number) =>
  z.number().int('Use whole cents').min(0, 'Cannot be negative').max(maxDollars * 100, `At most $${maxDollars.toLocaleString('en-US')}`);
const bps = (max: number) => z.number().int().min(0).max(max);

export const businessSettingsSchema = z
  .strictObject({
    timezone: z.string().min(1).max(64).refine(isValidTimeZone, 'Unknown time zone'),
    /** 0–20% */
    salesTaxRateBps: bps(2000),
    diagnosticFeeCents: centsUpTo(10_000),
    diagnosticFeeTaxable: z.boolean(),
    afterHoursFeeCents: centsUpTo(10_000),
    afterHoursFeeTaxable: z.boolean(),
    commercialDiagnosticFeeCents: centsUpTo(10_000),
    commercialEmergencyDiagnosticFeeCents: centsUpTo(10_000),
    /** 0–100% */
    memberRepairDiscountBps: bps(10_000),
    memberAfterHoursWaiverAfterDays: z.number().int().min(0).max(365),
    regularHours: weeklyHoursSchema,
    officeHours: weeklyHoursSchema,
    emergencyDispatchFrom: clockSchema,
    emergencyDispatchUntil: clockSchema,
    holidays: z
      .array(z.string().refine(isRealDate, 'Use a real date, YYYY-MM-DD'))
      .max(100, 'At most 100 holidays')
      .refine((list) => new Set(list).size === list.length, 'Each holiday only once')
      .transform((list) => [...list].sort()),
    estimateValidityDays: z.number().int().min(1).max(365),
    membershipGraceDays: z.number().int().min(0).max(60),
    deepFreezeMonthlyCents: centsUpTo(1_000),
    deepFreezeExtraSystemMonthlyCents: centsUpTo(1_000),
    deepFreezeVisitsPerYear: z.number().int().min(1).max(12),
    glacierVisitsPerYear: z.number().int().min(1).max(52),
    defaultArrivalWindowMinutes: z
      .number()
      .int()
      .min(30, 'At least 30 minutes')
      .max(720, 'At most 12 hours')
      .refine((m) => m % 15 === 0, 'Use steps of 15 minutes'),
  })
  .refine((s) => toMinutes(s.emergencyDispatchFrom) < toMinutes(s.emergencyDispatchUntil), {
    message: 'Emergency dispatch must end after it starts',
    path: ['emergencyDispatchUntil'],
  });

/** PUT /team/settings body. */
export type UpdateBusinessSettingsInput = z.input<typeof businessSettingsSchema>;

// Compile-time check: the schema produces exactly BusinessSettings.
type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const settingsSchemaMatches: Exact<z.output<typeof businessSettingsSchema>, BusinessSettings> = true;
void settingsSchemaMatches;

export interface BusinessSettingsDto {
  settings: BusinessSettings;
  /** Null while the defaults have never been changed. */
  updatedAt: string | null;
  updatedBy: { id: string; name: string } | null;
}

// Operations (owner): backups, scheduled tasks and health. Served by the API's system module.

export interface BackupRunDto {
  id: string;
  startedAt: string;
  finishedAt: string | null;
  /** null while running. */
  ok: boolean | null;
  /** Where the encrypted file lives in the backup bucket. */
  storageKey: string | null;
  byteSize: number | null;
  sha256: string | null;
  /** "schedule" | "manual" | "cli" */
  trigger: string;
  error: string | null;
}

export interface BackupListDto {
  items: BackupRunDto[];
  /** False when the backup bucket or encryption key is missing (see docs/OPERATIONS.md). */
  configured: boolean;
  retentionDays: number;
  lastSuccessAt: string | null;
  /** Set when a manual backup was requested and the worker has not started it yet. */
  pendingRequestAt: string | null;
}

export interface BackupRequestDto {
  requestedAt: string;
}

export interface ScheduledTaskDto {
  name: string;
  lastStartedAt: string | null;
  lastFinishedAt: string | null;
  lastOk: boolean | null;
  lastError: string | null;
  lastResult: string | null;
}

export interface SystemStatusDto {
  tasks: ScheduledTaskDto[];
  outbox: { queued: number; sending: number; failedLast24h: number; sentLast24h: number };
}

export interface HealthDto {
  status: 'ok' | 'degraded';
  database: 'ok' | 'unreachable';
  time: string;
}

/**
 * GET /api/v1/business-info (public): what customers may see about prices and
 * hours. Mirrors BusinessSettings but only the customer-facing values.
 */
export interface PublicBusinessInfoDto {
  timezone: string;
  salesTaxRateBps: number;
  diagnosticFeeCents: number;
  diagnosticFeeTaxable: boolean;
  afterHoursFeeCents: number;
  memberRepairDiscountBps: number;
  memberAfterHoursWaiverAfterDays: number;
  deepFreezeMonthlyCents: number;
  /** Monthly price of each additional system on a Deep Freeze membership. */
  deepFreezeExtraSystemMonthlyCents: number;
  deepFreezeVisitsPerYear: number;
  estimateValidityDays: number;
  officeHours: BusinessSettings['officeHours'];
  regularHours: BusinessSettings['regularHours'];
  /** Days (YYYY-MM-DD, local) the office is closed, so "call our office" screens show the right hours. */
  holidays: string[];
  emergencyDispatchFrom: string;
  emergencyDispatchUntil: string;
  /** The office line, E.164 ("+17863727744") and as people read it ("(786) 372-7744"). */
  phone: string;
  phoneDisplay: string;
  email: string;
  /**
   * True only on a demo API (DEMO_SIGN_IN_WITHOUT_CODE): customers are signed in as soon as they
   * give their phone or email, and no text message or email goes out, so the app says so instead
   * of promising a code. Always false in production.
   */
  signInWithoutCode: boolean;
}

/**
 * GET /team/settings/field: the part of the settings a technician needs
 * (hours, fees, time zone). The full document (GET /team/settings) is for the
 * office (jobs.schedule). Dispatch hours and membership prices stay out.
 */
export const FIELD_SETTINGS_KEYS = [
  'timezone',
  'regularHours',
  'officeHours',
  'holidays',
  'emergencyDispatchFrom',
  'emergencyDispatchUntil',
  'salesTaxRateBps',
  'diagnosticFeeCents',
  'diagnosticFeeTaxable',
  'afterHoursFeeCents',
  'afterHoursFeeTaxable',
  'defaultArrivalWindowMinutes',
] as const satisfies readonly (keyof BusinessSettings)[];
export type FieldSettingsKey = (typeof FIELD_SETTINGS_KEYS)[number];
export type FieldSettingsDto = Pick<BusinessSettings, FieldSettingsKey>;
