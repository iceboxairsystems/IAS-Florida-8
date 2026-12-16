/** Postgres enums, generated from the shared domain enums so values never drift. */
import { pgEnum } from 'drizzle-orm/pg-core';
import {
  BUILDING_SHAPES,
  CUSTOMER_STATUSES,
  CUSTOMER_TYPES,
  COUNTIES,
  EQUIPMENT_SPOTS,
  EQUIPMENT_STATUSES,
  EQUIPMENT_TYPES,
  ESTIMATE_STATUSES,
  FINDING_RESULTS,
  INVOICE_STATUSES,
  JOB_EVENT_TYPES,
  JOB_STATUSES,
  JOB_TYPES,
  LANGUAGES,
  LINE_KINDS,
  MEMBERSHIP_PLANS,
  MEMBERSHIP_STATUSES,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_KEYS,
  NOTIFICATION_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  PORTAL_USER_STATUSES,
  PRICE_BOOK_CATEGORIES,
  ATTACHMENT_OWNER_TYPES,
  SERVICE_REQUEST_KINDS,
  SERVICE_REQUEST_STATUSES,
  STAFF_ROLES,
  PAYMENT_CHANNELS,
  GLACIER_BILLING_INTERVALS,
  CLIENT_PLATFORMS,
  PUSH_PLATFORMS,
} from '@ias/shared';

export const languageEnum = pgEnum('language', LANGUAGES);
export const staffRoleEnum = pgEnum('staff_role', STAFF_ROLES);
export const customerTypeEnum = pgEnum('customer_type', CUSTOMER_TYPES);
export const customerStatusEnum = pgEnum('customer_status', CUSTOMER_STATUSES);
export const portalUserStatusEnum = pgEnum('portal_user_status', PORTAL_USER_STATUSES);
export const countyEnum = pgEnum('county', COUNTIES);
export const equipmentTypeEnum = pgEnum('equipment_type', EQUIPMENT_TYPES);
export const equipmentStatusEnum = pgEnum('equipment_status', EQUIPMENT_STATUSES);
export const buildingShapeEnum = pgEnum('building_shape', BUILDING_SHAPES);
export const equipmentSpotEnum = pgEnum('equipment_spot', EQUIPMENT_SPOTS);
export const jobTypeEnum = pgEnum('job_type', JOB_TYPES);
export const jobStatusEnum = pgEnum('job_status', JOB_STATUSES);
export const jobEventTypeEnum = pgEnum('job_event_type', JOB_EVENT_TYPES);
export const serviceRequestKindEnum = pgEnum('service_request_kind', SERVICE_REQUEST_KINDS);
export const serviceRequestStatusEnum = pgEnum('service_request_status', SERVICE_REQUEST_STATUSES);
export const findingResultEnum = pgEnum('finding_result', FINDING_RESULTS);
export const estimateStatusEnum = pgEnum('estimate_status', ESTIMATE_STATUSES);
export const invoiceStatusEnum = pgEnum('invoice_status', INVOICE_STATUSES);
export const lineKindEnum = pgEnum('line_kind', LINE_KINDS);
export const paymentMethodEnum = pgEnum('payment_method', PAYMENT_METHODS);
export const paymentStatusEnum = pgEnum('payment_status', PAYMENT_STATUSES);
export const membershipPlanEnum = pgEnum('membership_plan', MEMBERSHIP_PLANS);
export const membershipStatusEnum = pgEnum('membership_status', MEMBERSHIP_STATUSES);
export const notificationChannelEnum = pgEnum('notification_channel', NOTIFICATION_CHANNELS);
export const notificationStatusEnum = pgEnum('notification_status', NOTIFICATION_STATUSES);
export const notificationKeyEnum = pgEnum('notification_key', NOTIFICATION_KEYS);
export const attachmentOwnerTypeEnum = pgEnum('attachment_owner_type', ATTACHMENT_OWNER_TYPES);
export const priceBookCategoryEnum = pgEnum('price_book_category', PRICE_BOOK_CATEGORIES);
export const paymentChannelEnum = pgEnum('payment_channel', PAYMENT_CHANNELS);
export const billingIntervalEnum = pgEnum('billing_interval', GLACIER_BILLING_INTERVALS);
/** Where a session was opened from (X-Client-Platform): web, ios or android. */
export const clientPlatformEnum = pgEnum('client_platform', CLIENT_PLATFORMS);
export const pushPlatformEnum = pgEnum('push_platform', PUSH_PLATFORMS);
/** Single-use staff links (modules/auth/common.ts `ActionPurpose`). */
export const ACTION_TOKEN_PURPOSES = ['staff_invite', 'staff_password_reset'] as const;
export const actionTokenPurposeEnum = pgEnum('action_token_purpose', ACTION_TOKEN_PURPOSES);
export const actorTypeEnum = pgEnum('actor_type', ['staff', 'customer', 'system', 'stripe']);
export const sessionSubjectEnum = pgEnum('session_subject', ['staff', 'portal']);
export const otpPurposeEnum = pgEnum('otp_purpose', ['portal_login', 'portal_signup', 'staff_password_reset']);
