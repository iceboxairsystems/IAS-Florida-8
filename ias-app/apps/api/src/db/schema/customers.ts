import { sql } from 'drizzle-orm';
import { boolean, check, date, index, integer, numeric, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { id, timestamps, ts } from './columns';
import {
  buildingShapeEnum,
  countyEnum,
  customerStatusEnum,
  customerTypeEnum,
  equipmentSpotEnum,
  equipmentStatusEnum,
  equipmentTypeEnum,
  languageEnum,
  portalUserStatusEnum,
} from './enums';
import { staffUsers } from './staff';

/** A household (residential) or a business (commercial). */
export const customers = pgTable(
  'customers',
  {
    id: id(),
    type: customerTypeEnum().notNull(),
    status: customerStatusEnum().notNull().default('active'),
    /** Person's full name for homes, company name for businesses. Used in lists and search. */
    displayName: text().notNull(),
    companyName: text(),
    firstName: text(),
    lastName: text(),
    /** E.164, e.g. +13055551234 */
    phone: text(),
    email: text(),
    language: languageEnum().notNull().default('en'),
    /** Text-message consent (TCPA). Never send SMS without it. */
    smsConsent: boolean().notNull().default(false),
    smsConsentAt: ts(),
    /** Where consent was captured: "client_app", "office_phone", "web_form"... */
    smsConsentSource: text(),
    emailOptOut: boolean().notNull().default(false),
    /** Internal notes, never shown to the customer. */
    internalNotes: text(),
    stripeCustomerId: text(),
    /** Imported from Housecall Pro: their id, to avoid duplicates on re-import. */
    externalRef: text(),
    createdById: uuid().references(() => staffUsers.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [
    index('customers_display_name_idx').on(sql`lower(${t.displayName})`),
    index('customers_phone_idx').on(t.phone),
    index('customers_email_idx').on(t.email),
    uniqueIndex('customers_stripe_customer_key').on(t.stripeCustomerId),
    uniqueIndex('customers_external_ref_key').on(t.externalRef),
  ],
);

/** People allowed to talk for / approve work for a customer (spouse, property manager...). */
export const customerContacts = pgTable(
  'customer_contacts',
  {
    id: id(),
    customerId: uuid()
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    role: text(),
    phone: text(),
    email: text(),
    language: languageEnum().notNull().default('en'),
    canApprove: boolean().notNull().default(false),
    isPrimary: boolean().notNull().default(false),
    smsConsent: boolean().notNull().default(false),
    smsConsentAt: ts(),
    /** Where the latest consent decision was captured (same values as customers.smsConsentSource). */
    smsConsentSource: text(),
    ...timestamps(),
  },
  (t) => [
    index('customer_contacts_customer_idx').on(t.customerId),
    // Inbound texts, consent checks and portal linking look contacts up by phone or e-mail.
    index('customer_contacts_phone_idx').on(t.phone),
    index('customer_contacts_email_idx').on(t.email),
  ],
);

/**
 * People who sign in to the client app with a one-time code. New sign-ups are
 * `pending` until the office approves them and links them to a customer.
 */
export const portalUsers = pgTable(
  'portal_users',
  {
    id: id(),
    customerId: uuid().references(() => customers.id, { onDelete: 'set null' }),
    contactId: uuid().references(() => customerContacts.id, { onDelete: 'set null' }),
    status: portalUserStatusEnum().notNull().default('pending'),
    name: text().notNull(),
    phone: text(),
    email: text(),
    language: languageEnum().notNull().default('en'),
    /** What the person typed when registering (address, company), for the office to match. */
    signupDetails: text(),
    smsConsent: boolean().notNull().default(false),
    smsConsentAt: ts(),
    /** Where the latest consent decision was captured ("client_app" when the person changed it in the app). */
    smsConsentSource: text(),
    canApprove: boolean().notNull().default(true),
    approvedById: uuid().references(() => staffUsers.id, { onDelete: 'set null' }),
    approvedAt: ts(),
    rejectedReason: text(),
    lastLoginAt: ts(),
    deletedAt: ts(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('portal_users_phone_key').on(t.phone).where(sql`${t.deletedAt} is null`),
    uniqueIndex('portal_users_email_key').on(t.email).where(sql`${t.deletedAt} is null`),
    index('portal_users_customer_idx').on(t.customerId),
    index('portal_users_status_idx').on(t.status),
  ],
);

/** Service address. A customer can have several (home, rental, offices). */
export const properties = pgTable(
  'properties',
  {
    id: id(),
    customerId: uuid()
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    label: text(),
    line1: text().notNull(),
    line2: text(),
    city: text().notNull(),
    state: text().notNull().default('FL'),
    zip: text().notNull(),
    county: countyEnum().notNull().default('miami_dade'),
    latitude: numeric({ precision: 9, scale: 6, mode: 'number' }),
    longitude: numeric({ precision: 9, scale: 6, mode: 'number' }),
    /** Gate code, parking, pets... Visible to staff only. */
    accessNotes: text(),
    isBilling: boolean().notNull().default(false),
    /**
     * Kind of building drawn in the client app's 3D model. Null = house for
     * residential customers, office for commercial (defaultBuildingShape).
     */
    buildingShape: buildingShapeEnum(),
    /** Floors of the building (1–60), for the 3D model. */
    floors: integer().notNull().default(1),
    archivedAt: ts(),
    ...timestamps(),
  },
  (t) => [
    index('properties_customer_idx').on(t.customerId),
    check('properties_floors_range', sql`${t.floors} between 1 and 60`),
  ],
);

/** A piece of equipment at a property, with its full service history through jobs and findings. */
export const equipment = pgTable(
  'equipment',
  {
    id: id(),
    propertyId: uuid()
      .notNull()
      .references(() => properties.id, { onDelete: 'cascade' }),
    type: equipmentTypeEnum().notNull(),
    status: equipmentStatusEnum().notNull().default('active'),
    /** Friendly name shown to the customer: "Upstairs AC", "Roof unit 3". */
    name: text(),
    brand: text(),
    model: text(),
    serial: text(),
    tonnage: numeric({ precision: 7, scale: 2, mode: 'number' }),
    seer: numeric({ precision: 5, scale: 1, mode: 'number' }),
    refrigerant: text(),
    filterSize: text(),
    installDate: date({ mode: 'string' }),
    warrantyExpires: date({ mode: 'string' }),
    /** Where it is: attic, closet, roof, garage... */
    location: text(),
    /** Where it sits in the 3D model. Null = inferred from location and type (inferEquipmentSpot). */
    spot: equipmentSpotEnum(),
    /** Floor it is on (1–60), for units inside; null = first floor. */
    floor: integer(),
    notes: text(),
    /**
     * Code printed on the unit's QR sticker (12 characters, see QR_TOKEN_ALPHABET in
     * @ias/shared). The sticker opens <client app>/q/<qrToken>; only the customer the
     * unit belongs to can resolve it. Null until staff print the first sticker.
     */
    qrToken: text(),
    ...timestamps(),
  },
  (t) => [
    index('equipment_property_idx').on(t.propertyId),
    index('equipment_serial_idx').on(t.serial),
    uniqueIndex('equipment_qr_token_key').on(t.qrToken),
    check('equipment_floor_range', sql`${t.floor} between 1 and 60`),
  ],
);
