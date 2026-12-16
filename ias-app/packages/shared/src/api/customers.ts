/**
 * API contract: customers (team app, /api/v1/team).
 * Customers, contacts, properties, equipment, customer history, registrations
 * from the client app, portal users, Housecall Pro import and service requests.
 *
 * Request schemas are validated on the server with `parse(schema, input)`;
 * the apps import the same schemas for their forms and the DTO types for
 * responses. Dates in responses are ISO 8601 strings.
 */
import { z } from 'zod';
import type { PreferredTimeSlot } from '../requests';
import {
  BUILDING_SHAPES,
  COUNTIES,
  CUSTOMER_STATUSES,
  CUSTOMER_TYPES,
  EQUIPMENT_SPOTS,
  EQUIPMENT_STATUSES,
  EQUIPMENT_TYPES,
  REFRIGERANTS,
  SERVICE_REQUEST_STATUSES,
  type AttachmentOwnerType,
  type BuildingShape,
  type County,
  type CustomerStatus,
  type CustomerType,
  type EquipmentSpot,
  type EquipmentStatus,
  type EquipmentType,
  type EstimateStatus,
  type FindingResult,
  type InvoiceStatus,
  type JobStatus,
  type JobType,
  type Language,
  type MembershipPlan,
  type MembershipStatus,
  type PaymentMethodKind,
  type PaymentStatus,
  type PortalUserStatus,
  type ServiceRequestKind,
  type ServiceRequestStatus,
} from '../enums';
import { normalizeEmail, normalizeUsPhone } from '../format';
import { MODEL3D_MAX_FLOORS, MODEL3D_MIN_FLOORS } from '../model3d';
import { dateSchema, idSchema, languageSchema, pageQuerySchema } from './common';

// ---------------------------------------------------------------------------
// Reusable field schemas (also used by the portal contract)
// ---------------------------------------------------------------------------

/** Required text: trimmed, not empty. */
export const requiredText = (max: number) =>
  z.string().trim().min(1, 'This field is required').max(max, `Use at most ${max} characters`);

/** Optional text: trimmed; an empty string clears the value (null). */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters`)
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .optional();

/** Optional US phone: outputs E.164; an empty string clears it. */
export const optionalPhoneSchema = z
  .string()
  .trim()
  .max(32)
  .transform((value, ctx) => {
    if (value === '') return null;
    const phone = normalizeUsPhone(value);
    if (!phone) {
      ctx.addIssue({ code: 'custom', message: 'Enter a valid US phone number' });
      return z.NEVER;
    }
    return phone;
  })
  .nullable()
  .optional();

/** Optional email: lower-cased; an empty string clears it. */
export const optionalEmailSchema = z
  .string()
  .trim()
  .max(254)
  .transform((value, ctx) => {
    if (value === '') return null;
    if (!z.email().safeParse(value).success) {
      ctx.addIssue({ code: 'custom', message: 'Enter a valid email address' });
      return z.NEVER;
    }
    return normalizeEmail(value);
  })
  .nullable()
  .optional();

export const zipSchema = z
  .string()
  .trim()
  .regex(/^\d{5}(-\d{4})?$/, 'Enter a 5-digit ZIP code');

export const stateSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, 'Use the 2-letter state code');

/** Query-string boolean: "true" / "false" / "1" / "0". */
export const queryBooleanSchema = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const nonEmpty = (value: Record<string, unknown>) =>
  Object.values(value).some((v) => v !== undefined);
const NOTHING_TO_UPDATE = 'Nothing to update';

// ---------------------------------------------------------------------------
// SMS consent
// ---------------------------------------------------------------------------

/** Where an SMS consent decision was captured. Stored with the timestamp and in the audit log. */
export const SMS_CONSENT_SOURCES = [
  'office_phone',
  'in_person',
  'technician_device',
  'web_form',
  'written',
  'client_app',
  'import',
] as const;
export type SmsConsentSource = (typeof SMS_CONSENT_SOURCES)[number];

/** Sources the office can pick when it records consent by hand. */
export const STAFF_SMS_CONSENT_SOURCES = [
  'office_phone',
  'in_person',
  'technician_device',
  'web_form',
  'written',
] as const;
export const staffSmsConsentSourceSchema = z.enum(STAFF_SMS_CONSENT_SOURCES);

// ---------------------------------------------------------------------------
// Properties (service addresses)
// ---------------------------------------------------------------------------

const latitudeSchema = z.number().min(-90).max(90);
const longitudeSchema = z.number().min(-180).max(180);

/** Kind of building for the 3D model; null = automatic (house for homes, office for businesses). */
export const buildingShapeSchema = z.enum(BUILDING_SHAPES).nullable();
/** Floors of a building, 1 to 60. */
export const floorsSchema = z
  .number()
  .int('Use a whole number of floors')
  .min(MODEL3D_MIN_FLOORS, 'At least 1 floor')
  .max(MODEL3D_MAX_FLOORS, 'At most 60 floors');

const propertyFields = {
  label: optionalText(60),
  line1: requiredText(200),
  line2: optionalText(100),
  city: requiredText(100),
  state: stateSchema,
  zip: zipSchema,
  county: z.enum(COUNTIES),
  /** Gate code, parking, pets... Staff only, never shown to the customer. */
  accessNotes: optionalText(2000),
  isBilling: z.boolean(),
  latitude: latitudeSchema.nullable().optional(),
  longitude: longitudeSchema.nullable().optional(),
  buildingShape: buildingShapeSchema.optional(),
  floors: floorsSchema,
};

export const propertyCreateSchema = z.object({
  ...propertyFields,
  state: stateSchema.default('FL'),
  /** Guessed from the ZIP code (Miami-Dade / Broward) when omitted. */
  county: z.enum(COUNTIES).optional(),
  isBilling: z.boolean().default(false),
  floors: floorsSchema.default(1),
});
export type PropertyCreateInput = z.input<typeof propertyCreateSchema>;

export const propertyUpdateSchema = z
  .object(propertyFields)
  .partial()
  .refine(nonEmpty, NOTHING_TO_UPDATE);
export type PropertyUpdateInput = z.input<typeof propertyUpdateSchema>;

// ---------------------------------------------------------------------------
// Contacts (people authorized to approve)
// ---------------------------------------------------------------------------

const contactFields = {
  name: requiredText(120),
  /** Spouse, property manager, tenant... */
  role: optionalText(60),
  phone: optionalPhoneSchema,
  email: optionalEmailSchema,
  language: languageSchema,
  canApprove: z.boolean(),
  isPrimary: z.boolean(),
  smsConsent: z.boolean(),
  smsConsentSource: staffSmsConsentSourceSchema,
};

export const contactCreateSchema = z
  .object({
    ...contactFields,
    language: languageSchema.default('en'),
    canApprove: z.boolean().default(false),
    isPrimary: z.boolean().default(false),
    smsConsent: z.boolean().default(false),
    smsConsentSource: staffSmsConsentSourceSchema.default('office_phone'),
  })
  .superRefine((value, ctx) => {
    if (value.smsConsent && !value.phone) {
      ctx.addIssue({
        code: 'custom',
        path: ['phone'],
        message: 'A phone number is needed for text messages',
      });
    }
  });
export type ContactCreateInput = z.input<typeof contactCreateSchema>;

export const contactUpdateSchema = z
  .object(contactFields)
  .partial()
  .refine(nonEmpty, NOTHING_TO_UPDATE);
export type ContactUpdateInput = z.input<typeof contactUpdateSchema>;

// ---------------------------------------------------------------------------
// Customers
// ---------------------------------------------------------------------------

const customerFields = {
  type: z.enum(CUSTOMER_TYPES),
  firstName: optionalText(80),
  lastName: optionalText(80),
  /** Required for commercial customers; optional for homes. */
  companyName: optionalText(150),
  phone: optionalPhoneSchema,
  email: optionalEmailSchema,
  language: languageSchema,
  smsConsent: z.boolean(),
  /** Where consent was given. Used only when smsConsent changes. */
  smsConsentSource: staffSmsConsentSourceSchema,
  emailOptOut: z.boolean(),
  /** Never shown to the customer. */
  internalNotes: optionalText(5000),
};

export const customerCreateSchema = z
  .object({
    ...customerFields,
    language: languageSchema.default('en'),
    smsConsent: z.boolean().default(false),
    smsConsentSource: staffSmsConsentSourceSchema.default('office_phone'),
    emailOptOut: z.boolean().default(false),
    /** Optional first service address, created in the same transaction. */
    property: propertyCreateSchema.optional(),
    contacts: z.array(contactCreateSchema).max(20).default([]),
  })
  .superRefine((value, ctx) => {
    if (value.type === 'commercial' && !value.companyName) {
      ctx.addIssue({ code: 'custom', path: ['companyName'], message: 'Enter the company name' });
    }
    if (value.type === 'residential' && !value.firstName && !value.lastName) {
      ctx.addIssue({ code: 'custom', path: ['firstName'], message: "Enter the customer's name" });
    }
    if (value.smsConsent && !value.phone) {
      ctx.addIssue({
        code: 'custom',
        path: ['phone'],
        message: 'A phone number is needed for text messages',
      });
    }
  });
export type CustomerCreateInput = z.input<typeof customerCreateSchema>;

export const customerUpdateSchema = z
  .object(customerFields)
  .partial()
  .refine(nonEmpty, NOTHING_TO_UPDATE);
export type CustomerUpdateInput = z.input<typeof customerUpdateSchema>;

export const customerListQuerySchema = pageQuerySchema.extend({
  type: z.enum(CUSTOMER_TYPES).optional(),
  /** Default: active customers only. */
  status: z.enum([...CUSTOMER_STATUSES, 'all']).default('active'),
  /** true = has a current membership (active, past due or paused). */
  hasMembership: queryBooleanSchema.optional(),
});
export type CustomerListQuery = z.input<typeof customerListQuerySchema>;

/** Check for existing customers before creating one (the form calls this as the user types). */
export const customerDuplicateQuerySchema = z
  .object({
    phone: optionalPhoneSchema,
    email: optionalEmailSchema,
    excludeId: idSchema.optional(),
  })
  .refine((v) => Boolean(v.phone || v.email), 'Enter a phone or an email');

// ---------------------------------------------------------------------------
// Equipment
// ---------------------------------------------------------------------------

const decimals = (value: number, places: number) => {
  const scaled = value * 10 ** places;
  return Math.abs(scaled - Math.round(scaled)) < 1e-6;
};

const EARLIEST_INSTALL_DATE = '1950-01-01';
const tomorrowIso = () => new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

const equipmentFields = {
  type: z.enum(EQUIPMENT_TYPES),
  status: z.enum(EQUIPMENT_STATUSES),
  /** Friendly name the customer sees: "Upstairs AC", "Roof unit 3". */
  name: optionalText(80),
  brand: optionalText(80),
  model: optionalText(80),
  serial: optionalText(80),
  /** Nominal tons, 0.5 to 9,999.99 (residential 1.5–5, commercial chillers up to thousands of tons). */
  tonnage: z
    .number()
    .min(0.5, 'Tonnage must be at least 0.5')
    .max(9999.99, 'Tonnage must be at most 9,999.99')
    .refine((v) => decimals(v, 2), 'Use at most 2 decimals')
    .nullable()
    .optional(),
  /** SEER / SEER2 rating, 8 to 45. */
  seer: z
    .number()
    .min(8, 'SEER must be at least 8')
    .max(45, 'SEER must be at most 45')
    .refine((v) => decimals(v, 1), 'Use at most 1 decimal')
    .nullable()
    .optional(),
  refrigerant: z.enum(REFRIGERANTS).nullable().optional(),
  /** e.g. "20x25x1" */
  filterSize: optionalText(40),
  installDate: dateSchema
    .refine((v) => v >= EARLIEST_INSTALL_DATE, 'Install date is too far in the past')
    .refine((v) => v <= tomorrowIso(), 'Install date cannot be in the future')
    .nullable()
    .optional(),
  warrantyExpires: dateSchema.nullable().optional(),
  /** Attic, closet, roof, garage... */
  location: optionalText(120),
  /** Where it sits in the 3D model; null = guessed from location and type. */
  spot: z.enum(EQUIPMENT_SPOTS).nullable().optional(),
  /** Floor it is on (units inside); null = first floor. */
  floor: floorsSchema.nullable().optional(),
  /** Staff notes, never shown to the customer. */
  notes: optionalText(2000),
};

export const equipmentCreateSchema = z
  .object({ ...equipmentFields, status: z.enum(EQUIPMENT_STATUSES).default('active') })
  .superRefine((value, ctx) => {
    if (value.installDate && value.warrantyExpires && value.warrantyExpires < value.installDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['warrantyExpires'],
        message: 'Warranty cannot end before the install date',
      });
    }
  });
export type EquipmentCreateInput = z.input<typeof equipmentCreateSchema>;

export const equipmentUpdateSchema = z
  .object(equipmentFields)
  .partial()
  .refine(nonEmpty, NOTHING_TO_UPDATE);
export type EquipmentUpdateInput = z.input<typeof equipmentUpdateSchema>;

// ---------------------------------------------------------------------------
// Registrations and portal users
// ---------------------------------------------------------------------------

export const registrationApproveSchema = z
  .object({
    /** Link to an existing customer... */
    customerId: idSchema.optional(),
    /** ...or create the customer now (phone, email and language default to the registration's). */
    createCustomer: customerCreateSchema.optional(),
    /** Optional: the contact this person is (must belong to the customer). */
    contactId: idSchema.optional(),
    /** May this person approve estimates? Default true. */
    canApprove: z.boolean().optional(),
  })
  .refine((v) => Boolean(v.customerId) !== Boolean(v.createCustomer), {
    message: 'Choose an existing customer or create a new one',
    path: ['customerId'],
  })
  .refine((v) => !(v.contactId && v.createCustomer), {
    message: 'A contact can only be linked to an existing customer',
    path: ['contactId'],
  });
export type RegistrationApproveInput = z.input<typeof registrationApproveSchema>;

export const registrationRejectSchema = z.object({ reason: requiredText(500) });
export type RegistrationRejectInput = z.input<typeof registrationRejectSchema>;

export const portalUserUpdateSchema = z
  .object({
    canApprove: z.boolean().optional(),
    /** Disabling signs the person out everywhere. */
    status: z.enum(['active', 'disabled']).optional(),
  })
  .refine(nonEmpty, NOTHING_TO_UPDATE);
export type PortalUserUpdateInput = z.input<typeof portalUserUpdateSchema>;

// ---------------------------------------------------------------------------
// Housecall Pro import
// ---------------------------------------------------------------------------

export const customerImportSchema = z.object({
  /** The CSV file contents (UTF-8). */
  csv: z.string().min(1, 'The file is empty').max(10_000_000, 'The file is too large (10 MB max)'),
  /** Preview only (default). Send false to import. */
  dryRun: z.boolean().default(true),
});
export type CustomerImportInput = z.input<typeof customerImportSchema>;

/** Fields the importer recognizes in the CSV header. */
export const CUSTOMER_IMPORT_FIELDS = [
  'externalRef',
  'type',
  'firstName',
  'lastName',
  'displayName',
  'companyName',
  'mobilePhone',
  'homePhone',
  'workPhone',
  'email',
  'line1',
  'line2',
  'city',
  'state',
  'zip',
  'notes',
  'language',
  'smsConsent',
] as const;
export type CustomerImportField = (typeof CUSTOMER_IMPORT_FIELDS)[number];

export const CUSTOMER_IMPORT_MAX_ROWS = 10_000;

// ---------------------------------------------------------------------------
// Service requests (office side)
// ---------------------------------------------------------------------------

export const serviceRequestListQuerySchema = pageQuerySchema.extend({
  status: z.enum(SERVICE_REQUEST_STATUSES).optional(),
  customerId: idSchema.optional(),
});
export type ServiceRequestListQuery = z.input<typeof serviceRequestListQuerySchema>;

/** The reason is shown to the customer in the client app. */
export const serviceRequestDeclineSchema = z.object({ reason: requiredText(500) });
export type ServiceRequestDeclineInput = z.input<typeof serviceRequestDeclineSchema>;

// ---------------------------------------------------------------------------
// Response DTOs
// ---------------------------------------------------------------------------

export interface AddressSummaryDto {
  propertyId: string;
  label: string | null;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  zip: string;
  county: County;
}

export interface CustomerMembershipBadgeDto {
  plan: MembershipPlan;
  status: MembershipStatus;
}

export interface CustomerListItemDto {
  id: string;
  type: CustomerType;
  status: CustomerStatus;
  displayName: string;
  companyName: string | null;
  phone: string | null;
  email: string | null;
  language: Language;
  smsConsent: boolean;
  /** Billing address, else the first active property. */
  primaryAddress: AddressSummaryDto | null;
  propertyCount: number;
  /** Current membership (active, past due or paused), if any. */
  membership: CustomerMembershipBadgeDto | null;
  createdAt: string;
}

export interface ContactDto {
  id: string;
  customerId: string;
  name: string;
  role: string | null;
  phone: string | null;
  email: string | null;
  language: Language;
  canApprove: boolean;
  isPrimary: boolean;
  smsConsent: boolean;
  smsConsentAt: string | null;
  smsConsentSource: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EquipmentDto {
  id: string;
  propertyId: string;
  type: EquipmentType;
  status: EquipmentStatus;
  name: string | null;
  brand: string | null;
  model: string | null;
  serial: string | null;
  tonnage: number | null;
  seer: number | null;
  refrigerant: string | null;
  filterSize: string | null;
  installDate: string | null;
  warrantyExpires: string | null;
  location: string | null;
  /** Where it sits in the 3D model (null = guessed from location and type). */
  spot: EquipmentSpot | null;
  floor: number | null;
  notes: string | null;
  /** Code on the unit's QR sticker, null until one is printed. */
  qrToken: string | null;
  /** Link the sticker opens (client app /q/<token>), null without a sticker. */
  qrUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PropertyDto {
  id: string;
  customerId: string;
  label: string | null;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  zip: string;
  county: County;
  latitude: number | null;
  longitude: number | null;
  accessNotes: string | null;
  isBilling: boolean;
  /** Building drawn in the client app's 3D model; null = automatic (house / office by customer type). */
  buildingShape: BuildingShape | null;
  floors: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  equipment: EquipmentDto[];
}

export interface PortalUserAdminDto {
  id: string;
  customerId: string | null;
  contactId: string | null;
  status: PortalUserStatus;
  name: string;
  phone: string | null;
  email: string | null;
  language: Language;
  smsConsent: boolean;
  smsConsentAt: string | null;
  canApprove: boolean;
  approvedAt: string | null;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface CustomerMembershipSummaryDto {
  id: string;
  plan: MembershipPlan;
  status: MembershipStatus;
  propertyId: string | null;
  startedAt: string | null;
  currentPeriodEnd: string | null;
  nextMaintenanceDue: string | null;
  cancelAtPeriodEnd: boolean;
}

export interface CustomerCountsDto {
  properties: number;
  equipment: number;
  jobs: number;
  openJobs: number;
  estimates: number;
  openEstimates: number;
  invoices: number;
  unpaidInvoices: number;
  openRequests: number;
}

export interface CustomerDetailDto {
  id: string;
  type: CustomerType;
  status: CustomerStatus;
  displayName: string;
  companyName: string | null;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  email: string | null;
  language: Language;
  smsConsent: boolean;
  smsConsentAt: string | null;
  smsConsentSource: string | null;
  emailOptOut: boolean;
  internalNotes: string | null;
  /** Housecall Pro id when imported. */
  externalRef: string | null;
  createdAt: string;
  updatedAt: string;
  contacts: ContactDto[];
  /** Every property, archived ones included (check archivedAt). */
  properties: PropertyDto[];
  portalUsers: PortalUserAdminDto[];
  counts: CustomerCountsDto;
  /** Sum of open and partially paid invoice balances. */
  openBalanceCents: number;
  /** The membership that counts for pricing today (Deep Freeze), or null. */
  membership: { plan: MembershipPlan; status: MembershipStatus; startedAt: string } | null;
  /** Every membership that isn't canceled. */
  memberships: CustomerMembershipSummaryDto[];
}

export interface DuplicateMatchDto {
  id: string;
  type: CustomerType;
  status: CustomerStatus;
  displayName: string;
  phone: string | null;
  email: string | null;
  matchedOn: ('phone' | 'email')[];
}

export interface CustomerCreateResultDto {
  customer: CustomerDetailDto;
  /** Other customers with the same phone or email. The customer is created anyway; the UI warns. */
  possibleDuplicates: DuplicateMatchDto[];
}

export const CUSTOMER_HISTORY_KINDS = [
  'job',
  'estimate',
  'invoice',
  'payment',
  'membership',
  'service_request',
] as const;
export type CustomerHistoryKind = (typeof CUSTOMER_HISTORY_KINDS)[number];

interface HistoryBase {
  id: string;
  /** When it happened: completion, sending, issue, payment, start or request date. */
  at: string;
}

export type CustomerHistoryEntryDto =
  | (HistoryBase & {
      kind: 'job';
      number: number;
      type: JobType;
      status: JobStatus;
      summary: string;
      propertyId: string;
      scheduledStart: string | null;
      completedAt: string | null;
    })
  | (HistoryBase & {
      kind: 'estimate';
      number: number;
      title: string;
      status: EstimateStatus;
      jobId: string | null;
      propertyId: string;
    })
  | (HistoryBase & {
      kind: 'invoice';
      number: number;
      status: InvoiceStatus;
      totalCents: number;
      balanceCents: number;
      jobId: string | null;
    })
  | (HistoryBase & {
      kind: 'payment';
      method: PaymentMethodKind;
      status: PaymentStatus;
      amountCents: number;
      refundedCents: number;
      invoiceId: string | null;
      invoiceNumber: number | null;
    })
  | (HistoryBase & {
      kind: 'membership';
      plan: MembershipPlan;
      status: MembershipStatus;
      priceCents: number;
      canceledAt: string | null;
    })
  | (HistoryBase & {
      kind: 'service_request';
      requestKind: ServiceRequestKind;
      status: ServiceRequestStatus;
      description: string;
      jobId: string | null;
    });

export const customerHistoryQuerySchema = z.object({
  cursor: z.string().max(300).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  kinds: z
    .string()
    .max(200)
    .transform((value, ctx) => {
      const kinds = value
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean);
      for (const kind of kinds) {
        if (!(CUSTOMER_HISTORY_KINDS as readonly string[]).includes(kind)) {
          ctx.addIssue({ code: 'custom', message: `Unknown kind: ${kind}` });
          return z.NEVER;
        }
      }
      return kinds as CustomerHistoryKind[];
    })
    .optional(),
});

export interface EquipmentFindingDto {
  id: string;
  jobId: string;
  equipmentId: string | null;
  overall: FindingResult;
  checklist: { item: string; result: FindingResult; note?: string }[];
  readings: Record<string, string | number>;
  notes: string | null;
  visibleToCustomer: boolean;
  createdAt: string;
}

export interface EquipmentAttachmentDto {
  id: string;
  ownerType: AttachmentOwnerType;
  ownerId: string;
  jobId: string | null;
  equipmentId: string | null;
  contentType: string;
  byteSize: number;
  width: number | null;
  height: number | null;
  caption: string | null;
  visibleToCustomer: boolean;
  createdAt: string;
}

export interface EquipmentVisitDto {
  job: {
    id: string;
    number: number;
    type: JobType;
    status: JobStatus;
    summary: string;
    scheduledStart: string | null;
    completedAt: string | null;
    workSummary: string | null;
  };
  findings: EquipmentFindingDto[];
  estimates: { id: string; number: number; title: string; status: EstimateStatus }[];
  invoices: {
    id: string;
    number: number;
    status: InvoiceStatus;
    totalCents: number;
    balanceCents: number;
  }[];
}

export interface EquipmentHistoryDto {
  equipment: EquipmentDto;
  property: AddressSummaryDto & { customerId: string; customerName: string };
  /** Newest first. */
  visits: EquipmentVisitDto[];
  /** Photos and files of this equipment (its own, its findings' and job photos tagged with it). */
  attachments: EquipmentAttachmentDto[];
}

/** Which sign-in contact of a registration received and confirmed a code. */
export type RegistrationVerifiedChannel = 'phone' | 'email';

export interface RegistrationMatchDto {
  customerId: string;
  type: CustomerType;
  status: CustomerStatus;
  displayName: string;
  phone: string | null;
  email: string | null;
  primaryAddress: string | null;
  matchedOn: ('phone' | 'email' | 'name')[];
  /**
   * True when the match is on the contact the person proved they own (the verified phone or
   * email). A name-only match, or a match on a contact nobody has verified, is a hint for the
   * office, never proof: check before linking the account.
   */
  verified: boolean;
}

export interface RegistrationDto {
  id: string;
  name: string;
  /** The sign-in contacts: only the one the code went to (phone when given, else email). */
  phone: string | null;
  email: string | null;
  language: Language;
  /**
   * What the person typed when registering (address, company). A second contact typed at sign-up
   * (e.g. an email next to the phone) is appended here as information, marked "not verified".
   */
  signupDetails: string | null;
  smsConsent: boolean;
  /** Which contact confirmed a code; null until the person signs in for the first time. */
  verifiedChannel: RegistrationVerifiedChannel | null;
  verifiedAt: string | null;
  createdAt: string;
  suggestedMatches: RegistrationMatchDto[];
}

export interface RegistrationApproveResultDto {
  portalUser: PortalUserAdminDto;
  customerId: string;
  /** True when the customer was created by this approval. */
  customerCreated: boolean;
}

export type CustomerImportAction = 'create' | 'update' | 'skip' | 'error';

export interface CustomerImportRowDto {
  /** Line number in the file (the header is line 1). */
  line: number;
  action: CustomerImportAction;
  /** Set for create/update/skip after a real run, and for update/skip in a preview. */
  customerId: string | null;
  type: CustomerType | null;
  displayName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  externalRef: string | null;
  /** The row is not imported. */
  errors: string[];
  /** The row is imported but something was left out (e.g. an invalid phone). */
  warnings: string[];
}

export interface CustomerImportResultDto {
  dryRun: boolean;
  totalRows: number;
  summary: Record<CustomerImportAction, number>;
  /** Which CSV column was used for each field. */
  columns: Partial<Record<CustomerImportField, string>>;
  ignoredColumns: string[];
  rows: CustomerImportRowDto[];
}

export interface ServiceRequestDto {
  id: string;
  kind: ServiceRequestKind;
  status: ServiceRequestStatus;
  description: string;
  /** As stored (legacy free text, or the encoded slots + note); show `preferredTimeSlots` and `preferredTimesNote` instead. */
  preferredTimes: string | null;
  /** Stable choices from the client app, translated at display time (`PREFERRED_TIME_SLOT_LABELS`). */
  preferredTimeSlots: PreferredTimeSlot[];
  /** The person's own words about timing, or the whole legacy text. */
  preferredTimesNote: string | null;
  customer: {
    id: string;
    type: CustomerType;
    displayName: string;
    phone: string | null;
    email: string | null;
    language: Language;
  };
  property: AddressSummaryDto | null;
  equipment: {
    id: string;
    type: EquipmentType;
    name: string | null;
    brand: string | null;
    model: string | null;
  } | null;
  portalUser: { id: string; name: string; phone: string | null } | null;
  jobId: string | null;
  handledById: string | null;
  handledAt: string | null;
  declineReason: string | null;
  createdAt: string;
  updatedAt: string;
}
