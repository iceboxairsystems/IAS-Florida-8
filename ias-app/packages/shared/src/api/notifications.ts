/**
 * API contract: notifications (automatic messages to customers and staff).
 *
 * The owner can edit the text of every message per channel (text message,
 * email, push) and language, or turn it off. Templates use {{placeholders}};
 * each message accepts the variables listed in NOTIFICATION_TEMPLATE_VARS plus
 * the global ones (company name, phone, website).
 */
import { z } from 'zod';
import {
  LANGUAGES,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_KEYS,
  type Language,
  type NotificationChannel,
  type NotificationKey,
  type NotificationStatus,
} from '../enums';
import { idSchema } from './common';

/** Placeholders filled in automatically in every message. */
export const GLOBAL_TEMPLATE_VARS = ['companyName', 'companyPhone', 'companyWebsite'] as const;

/**
 * Placeholders each message may use (besides the global ones). Modules that
 * call notify() pass these values; anything missing renders as empty text and
 * the sentence is tidied up so the message still reads well.
 * Visits: `date` "Tuesday, December 1", `time` "8:00 AM", `window` "8:00 AM – 10:00 AM",
 * already in the customer's language and the business time zone.
 */
export const NOTIFICATION_TEMPLATE_VARS: Record<NotificationKey, readonly string[]> = {
  login_code: ['code', 'minutes'],
  registration_received: ['customerName'],
  registration_approved: ['customerName', 'link'],
  registration_rejected: ['customerName', 'reason'],
  job_scheduled: ['customerName', 'jobNumber', 'summary', 'address', 'date', 'time', 'window'],
  job_rescheduled: ['customerName', 'jobNumber', 'summary', 'address', 'date', 'time', 'window'],
  job_canceled: ['customerName', 'jobNumber', 'summary', 'address', 'date', 'time', 'window'],
  visit_reminder: ['customerName', 'jobNumber', 'summary', 'address', 'date', 'time', 'window', 'technicianName'],
  tech_en_route: ['customerName', 'jobNumber', 'summary', 'address', 'date', 'time', 'window', 'technicianName'],
  // billingNote: "You'll find the details and your invoice in the app" when something was billed, else a sentence without "invoice".
  job_completed: ['customerName', 'jobNumber', 'summary', 'address', 'date', 'time', 'window', 'technicianName', 'workSummary', 'billingNote'],
  estimate_sent: ['customerName', 'estimateNumber', 'title', 'amount', 'validUntil', 'link'],
  invoice_sent: ['customerName', 'invoiceNumber', 'amount', 'dueDate', 'link'],
  payment_receipt: ['customerName', 'amount', 'invoiceNumber', 'paymentMethod', 'paidDate', 'link'],
  payment_failed: ['customerName', 'amount', 'invoiceNumber', 'reason', 'link'],
  membership_started: ['customerName', 'planName', 'amount', 'link'],
  membership_canceled: ['customerName', 'planName', 'endDate', 'link'],
  maintenance_due: ['customerName', 'planName', 'dueDate', 'link'],
  staff_invite: ['staffName', 'inviterName', 'role', 'link', 'expiresText'],
  staff_password_reset: ['staffName', 'link', 'minutes'],
};

/** Placeholders a template for this message must keep (the message is useless without them). */
export const NOTIFICATION_REQUIRED_VARS: Partial<Record<NotificationKey, readonly string[]>> = {
  login_code: ['code'],
  staff_invite: ['link'],
  staff_password_reset: ['link'],
};

/** Channels that have a template for each message. */
export const NOTIFICATION_KEY_CHANNELS: Record<NotificationKey, readonly NotificationChannel[]> = {
  login_code: ['sms', 'email'],
  registration_received: ['sms', 'email'],
  registration_approved: ['sms', 'email', 'push'],
  registration_rejected: ['sms', 'email'],
  job_scheduled: ['sms', 'email', 'push'],
  job_rescheduled: ['sms', 'email', 'push'],
  job_canceled: ['sms', 'email', 'push'],
  visit_reminder: ['sms', 'email', 'push'],
  tech_en_route: ['sms', 'email', 'push'],
  job_completed: ['sms', 'email', 'push'],
  estimate_sent: ['sms', 'email', 'push'],
  invoice_sent: ['sms', 'email', 'push'],
  payment_receipt: ['sms', 'email', 'push'],
  payment_failed: ['sms', 'email', 'push'],
  membership_started: ['sms', 'email', 'push'],
  membership_canceled: ['sms', 'email', 'push'],
  maintenance_due: ['sms', 'email', 'push'],
  staff_invite: ['sms', 'email'],
  staff_password_reset: ['sms', 'email'],
};

/** Names shown in the owner's message settings. */
export const NOTIFICATION_KEY_LABELS: Record<NotificationKey, Record<Language, string>> = {
  login_code: { en: 'Sign-in code', es: 'Código de acceso' },
  registration_received: { en: 'Sign-up received', es: 'Registro recibido' },
  registration_approved: { en: 'Account approved', es: 'Cuenta aprobada' },
  registration_rejected: { en: 'Sign-up not approved', es: 'Registro no aprobado' },
  job_scheduled: { en: 'Visit scheduled', es: 'Visita agendada' },
  job_rescheduled: { en: 'Visit rescheduled', es: 'Visita reprogramada' },
  job_canceled: { en: 'Visit canceled', es: 'Visita cancelada' },
  visit_reminder: { en: 'Reminder the day before', es: 'Recordatorio el día antes' },
  tech_en_route: { en: 'Technician on the way', es: 'Técnico en camino' },
  job_completed: { en: 'Visit completed', es: 'Visita terminada' },
  estimate_sent: { en: 'Estimate sent', es: 'Presupuesto enviado' },
  invoice_sent: { en: 'Invoice sent', es: 'Factura enviada' },
  payment_receipt: { en: 'Payment receipt', es: 'Recibo de pago' },
  payment_failed: { en: 'Payment failed', es: 'Pago rechazado' },
  membership_started: { en: 'Membership started', es: 'Membresía activada' },
  membership_canceled: { en: 'Membership canceled', es: 'Membresía cancelada' },
  maintenance_due: { en: 'Maintenance due', es: 'Mantenimiento pendiente' },
  staff_invite: { en: 'Team invitation', es: 'Invitación al equipo' },
  staff_password_reset: { en: 'Team password reset', es: 'Cambio de contraseña del equipo' },
};

/** Limits enforced when the owner edits a template. */
export const TEMPLATE_LIMITS: Record<NotificationChannel, { subjectMax: number | null; bodyMax: number; maxSmsSegments?: number }> = {
  sms: { subjectMax: null, bodyMax: 480, maxSmsSegments: 2 },
  email: { subjectMax: 150, bodyMax: 5000 },
  push: { subjectMax: 60, bodyMax: 180 },
};

/** {{name}} placeholders: letters and digits, starting with a letter. */
export const TEMPLATE_VAR_NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

export const templateParamsSchema = z.object({
  key: z.enum(NOTIFICATION_KEYS),
  channel: z.enum(NOTIFICATION_CHANNELS),
  language: z.enum(LANGUAGES),
});
export type TemplateParams = z.infer<typeof templateParamsSchema>;

export const templateKeyParamsSchema = z.object({ key: z.enum(NOTIFICATION_KEYS) });

/** PUT /team/notification-templates/:key/:channel/:language */
export const updateTemplateSchema = z.strictObject({
  /** Email subject or push title. Ignored (must be empty) for text messages. */
  subject: z.string().trim().max(200).nullable().optional(),
  body: z.string().trim().min(1, 'Write the message').max(5000),
  enabled: z.boolean(),
});
export type UpdateTemplateInput = z.infer<typeof updateTemplateSchema>;

/** PUT /team/notification-templates/:key — turn a message on or off in every channel and language. */
export const setTemplateKeyEnabledSchema = z.strictObject({ enabled: z.boolean() });

const previewVarValue = z.union([z.string().max(500), z.number().finite()]);

/** POST /team/notification-templates/:key/:channel/:language/preview — preview saved or draft text. */
export const previewTemplateSchema = z.strictObject({
  /** Values to use instead of the sample ones. */
  vars: z
    .record(z.string().regex(TEMPLATE_VAR_NAME, 'Invalid variable name'), previewVarValue)
    .refine((v) => Object.keys(v).length <= 40, 'Too many variables')
    .optional(),
  /** Draft text to preview before saving. Omit to preview the saved template. */
  subject: z.string().trim().max(200).nullable().optional(),
  body: z.string().trim().min(1).max(5000).optional(),
});
export type PreviewTemplateInput = z.infer<typeof previewTemplateSchema>;

/** POST /team/notification-templates/test — sends the template with sample values to the signed-in owner. */
export const testTemplateSchema = z.strictObject({
  key: z.enum(NOTIFICATION_KEYS),
  channel: z.enum(NOTIFICATION_CHANNELS),
  language: z.enum(LANGUAGES).optional(),
  /** Phone (text message) or email. Default: the signed-in staff member's own phone or email. */
  to: z.string().trim().max(254).optional(),
});
export type TestTemplateInput = z.infer<typeof testTemplateSchema>;

/** GET /team/notifications?customerId= — message history of a customer. */
export const notificationHistoryQuerySchema = z.object({
  customerId: idSchema,
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type NotificationHistoryQuery = z.infer<typeof notificationHistoryQuerySchema>;

export const PUSH_PLATFORMS = ['ios', 'android'] as const;
export type PushPlatform = (typeof PUSH_PLATFORMS)[number];

/** POST /team/push-devices and /portal/push-devices */
export const registerPushDeviceSchema = z.strictObject({
  platform: z.enum(PUSH_PLATFORMS),
  /** APNs device token (hex) or Firebase registration token. */
  token: z
    .string()
    .trim()
    .min(32, 'Invalid device token')
    .max(4096)
    .regex(/^[A-Za-z0-9_:.-]+$/, 'Invalid device token'),
});
export type RegisterPushDeviceInput = z.infer<typeof registerPushDeviceSchema>;

// Responses

export interface NotificationTemplateDto {
  key: NotificationKey;
  channel: NotificationChannel;
  language: Language;
  /** Email subject or push title; null for text messages. */
  subject: string | null;
  body: string;
  enabled: boolean;
  /** True when the owner changed the text from the default. */
  customized: boolean;
  defaultSubject: string | null;
  defaultBody: string;
  /** Placeholders this template may use, e.g. ["customerName", "link", "companyName"]. */
  variables: string[];
  requiredVariables: string[];
  limits: { subjectMax: number | null; bodyMax: number; maxSmsSegments: number | null };
  updatedAt: string | null;
}

export interface NotificationTemplateListDto {
  items: NotificationTemplateDto[];
}

export interface NotificationTemplatePreviewDto {
  subject: string | null;
  /** Plain text (text message, push body or the email's text version). */
  body: string;
  /** Full branded email HTML (email only). */
  html: string | null;
  /** Text messages: how the carrier will split it. */
  sms: { characters: number; segments: number; encoding: 'GSM-7' | 'UCS-2' } | null;
  /** Problems that would stop this text from being saved (same format as validation errors). */
  errors: Record<string, string[]>;
}

export interface NotificationTestResultDto {
  id: string;
  channel: NotificationChannel;
  /** Masked destination, e.g. "(786) •••-7744". */
  destination: string;
}

export interface NotificationDto {
  id: string;
  key: NotificationKey;
  channel: NotificationChannel;
  language: Language;
  /** Phone, email or "iPhone"/"Android" for push (tokens are never returned). */
  destination: string;
  subject: string | null;
  /** Hidden for messages with codes or private links. */
  body: string;
  status: NotificationStatus;
  skipReason: string | null;
  attempts: number;
  lastError: string | null;
  sendAfter: string;
  sentAt: string | null;
  createdAt: string;
  related: { type: string; id: string } | null;
}

export interface PushDeviceDto {
  id: string;
  platform: PushPlatform;
  createdAt: string;
  lastSeenAt: string;
}
