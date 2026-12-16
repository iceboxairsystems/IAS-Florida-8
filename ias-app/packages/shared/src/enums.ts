/**
 * Domain enumerations shared by the API, the database schema and both apps.
 * The database uses these exact string values (Postgres enums), so changing a
 * value here requires a migration.
 */

export const LANGUAGES = ['en', 'es'] as const;
export type Language = (typeof LANGUAGES)[number];

export const STAFF_ROLES = ['owner', 'dispatcher', 'technician'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const CUSTOMER_TYPES = ['residential', 'commercial'] as const;
export type CustomerType = (typeof CUSTOMER_TYPES)[number];

export const CUSTOMER_STATUSES = ['active', 'archived'] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];

/** A person who signs in to the client app. New sign-ups wait for office approval. */
export const PORTAL_USER_STATUSES = ['pending', 'active', 'rejected', 'disabled', 'deleted'] as const;
export type PortalUserStatus = (typeof PORTAL_USER_STATUSES)[number];

export const COUNTIES = ['miami_dade', 'broward', 'other'] as const;
export type County = (typeof COUNTIES)[number];

export const EQUIPMENT_TYPES = [
  'split_system',
  'package_unit',
  'heat_pump',
  'mini_split',
  'air_handler',
  'condenser',
  'furnace',
  'fan_coil',
  'ahu',
  'chiller',
  'cooling_tower',
  'thermostat',
  'air_quality',
  'other',
] as const;
export type EquipmentType = (typeof EQUIPMENT_TYPES)[number];

export const REFRIGERANTS = ['R-410A', 'R-454B', 'R-32', 'R-22', 'R-134a', 'R-407C', 'other', 'unknown'] as const;
export type Refrigerant = (typeof REFRIGERANTS)[number];

export const EQUIPMENT_STATUSES = ['active', 'retired'] as const;
export type EquipmentStatus = (typeof EQUIPMENT_STATUSES)[number];

/** Kind of place drawn by the client app's 3D model of a property. */
export const BUILDING_SHAPES = ['house', 'townhouse', 'condo', 'office', 'tower', 'store', 'warehouse'] as const;
export type BuildingShape = (typeof BUILDING_SHAPES)[number];

/** Where a unit sits in the 3D model of its property. */
export const EQUIPMENT_SPOTS = ['inside', 'attic', 'outside', 'roof'] as const;
export type EquipmentSpot = (typeof EQUIPMENT_SPOTS)[number];

export const JOB_TYPES = [
  'service_call',
  'maintenance',
  'installation',
  'emergency',
  'estimate_visit',
  'commercial_maintenance',
] as const;
export type JobType = (typeof JOB_TYPES)[number];

export const JOB_STATUSES = [
  'unscheduled',
  'scheduled',
  'en_route',
  'in_progress',
  'completed',
  'canceled',
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const JOB_EVENT_TYPES = [
  'created',
  'scheduled',
  'rescheduled',
  'assigned',
  'unassigned',
  'en_route',
  'started',
  'paused',
  'resumed',
  'completed',
  'canceled',
  /** A canceled job brought back (scheduled again or waiting for a date). */
  'reopened',
  'note',
] as const;
export type JobEventType = (typeof JOB_EVENT_TYPES)[number];

export const SERVICE_REQUEST_KINDS = ['repair', 'maintenance', 'installation', 'emergency', 'estimate', 'other'] as const;
export type ServiceRequestKind = (typeof SERVICE_REQUEST_KINDS)[number];

export const SERVICE_REQUEST_STATUSES = ['new', 'scheduled', 'declined', 'canceled'] as const;
export type ServiceRequestStatus = (typeof SERVICE_REQUEST_STATUSES)[number];

/** Result of checking one item on a piece of equipment during a visit. */
export const FINDING_RESULTS = ['ok', 'attention', 'repair'] as const;
export type FindingResult = (typeof FINDING_RESULTS)[number];

export const ESTIMATE_STATUSES = ['draft', 'sent', 'viewed', 'approved', 'declined', 'expired', 'void'] as const;
export type EstimateStatus = (typeof ESTIMATE_STATUSES)[number];

export const INVOICE_STATUSES = ['draft', 'open', 'partially_paid', 'paid', 'void'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

/**
 * Kinds of line on an estimate or invoice.
 * `diagnostic_fee`, `after_hours_fee` and `member_discount` are added by the
 * pricing engine, never typed in by hand.
 */
export const LINE_KINDS = [
  'service',
  'labor',
  'material',
  'equipment',
  'fee',
  'discount',
  'diagnostic_fee',
  'after_hours_fee',
  'member_discount',
] as const;
export type LineKind = (typeof LINE_KINDS)[number];

export const PAYMENT_METHODS = ['card', 'us_bank_account', 'cash', 'check', 'other'] as const;
export type PaymentMethodKind = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_STATUSES = ['pending', 'processing', 'succeeded', 'failed', 'refunded', 'canceled'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const MEMBERSHIP_PLANS = ['deep_freeze', 'glacier'] as const;
export type MembershipPlan = (typeof MEMBERSHIP_PLANS)[number];

export const MEMBERSHIP_STATUSES = ['pending', 'active', 'past_due', 'paused', 'canceled'] as const;
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];

export const NOTIFICATION_CHANNELS = ['sms', 'email', 'push'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export const NOTIFICATION_STATUSES = ['queued', 'sending', 'sent', 'failed', 'skipped'] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

/** Every automatic message the business sends. The owner can edit the text or turn each one off. */
export const NOTIFICATION_KEYS = [
  'login_code',
  'registration_received',
  'registration_approved',
  /** One-time message when the office does not approve a sign-up ("call us"). */
  'registration_rejected',
  'job_scheduled',
  'job_rescheduled',
  'job_canceled',
  'visit_reminder',
  'tech_en_route',
  'job_completed',
  'estimate_sent',
  'invoice_sent',
  'payment_receipt',
  'payment_failed',
  'membership_started',
  'membership_canceled',
  'maintenance_due',
  'staff_invite',
  'staff_password_reset',
] as const;
export type NotificationKey = (typeof NOTIFICATION_KEYS)[number];

export const ATTACHMENT_OWNER_TYPES = ['job', 'equipment', 'finding', 'estimate', 'signature'] as const;
export type AttachmentOwnerType = (typeof ATTACHMENT_OWNER_TYPES)[number];

export const PRICE_BOOK_CATEGORIES = [
  'diagnostic',
  'repair',
  'maintenance',
  'installation',
  'ductwork',
  'drainage',
  'air_quality',
  'thermostat',
  'material',
  'plan',
  'commercial',
  'other',
] as const;
export type PriceBookCategory = (typeof PRICE_BOOK_CATEGORIES)[number];
