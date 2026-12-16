/**
 * Seeds the database. Safe to run any number of times (idempotent).
 *
 *   npm run db:seed -w @ias/api                 business settings + price book
 *   SEED_DEMO=true npm run db:seed -w @ias/api  + demo data for screenshots and testing
 *
 * Always: the business settings row (defaults, only if missing) and the price
 * book: the business plans (pricebook module's seedPriceBook, insert by code)
 * and the real list exported from Housecall Pro (seedPriceBookFromHousecall,
 * upsert by Housecall uuid; skipped with a note when the CSV exports are not on
 * this machine, see PRICEBOOK_DIR).
 *
 * Demo (SEED_DEMO=true, refused when NODE_ENV=production): owner, dispatcher
 * and two technicians with known development-only passwords (printed), 12
 * homes in Miami-Dade and Broward and 2 businesses with properties, equipment
 * and contacts, this week's jobs in every status, estimates (draft and sent),
 * invoices (open and paid), a Deep Freeze and a Glacier membership.
 * Demo phones use the fictional 555-01xx range and emails @example.com.
 *
 * The first real owner account is created with `npm run create-owner`.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import {
  DEEP_FREEZE_FIRST_VISIT_AFTER_PAYMENTS,
  DEFAULT_SETTINGS,
  priceInvoice,
  toLocal,
  type BusinessSettings,
  type BuildingShape,
  type CustomerType,
  type EquipmentType,
  type JobStatus,
  type JobType,
  type Language,
  type PricingLineInput,
} from '@ias/shared';
import { hashPassword } from '../lib/password';
import { getSettings } from '../lib/settings';
import { seedPriceBook, seedPriceBookFromHousecall } from '../modules/pricebook/seed';
import { addMonths, firstVisitDue, nextVisitDates, VISIT_HORIZON_MONTHS, visitIntervalMonths } from '../modules/memberships/schedule';
import { addDaysToDate, localTimeToInstant } from '../modules/notifications/time';
import { createDb, type Database, type DbOrTx } from './client';
import {
  businessSettings,
  customerContacts,
  customers,
  equipment,
  estimateLines,
  estimateOptions,
  estimates,
  invoiceLines,
  invoices,
  jobAssignments,
  jobEvents,
  jobs,
  membershipVisits,
  memberships,
  payments,
  portalUsers,
  properties,
  serviceRequests,
  staffUsers,
} from './schema';

/** Development-only password for every demo staff account. Never valid in production (demo refuses to run there). */
export const DEMO_PASSWORD = 'IAS-Demo-Pass-2026';
export const DEMO_OWNER_EMAIL = 'owner@demo.iasflorida.com';

export interface SeedOptions {
  demo: boolean;
  /** Password of the demo staff accounts (hosted demo: SEED_DEMO_PASSWORD, never the documented one). Default: DEMO_PASSWORD, local development only. */
  password?: string;
  nodeEnv?: string;
  now?: Date;
  log?: (line: string) => void;
}

export interface SeedResult {
  settingsCreated: boolean;
  demo: 'created' | 'already_present' | 'not_requested';
  credentials: { role: string; email: string; password: string }[];
}

export async function seed(db: Database, options: SeedOptions): Promise<SeedResult> {
  const log = options.log ?? (() => {});
  if (options.demo && options.nodeEnv === 'production') {
    throw new Error('Demo data is for development and testing only: refusing to seed it with NODE_ENV=production');
  }
  const inserted = await db
    .insert(businessSettings)
    .values({ id: 1, values: DEFAULT_SETTINGS })
    .onConflictDoNothing()
    .returning({ id: businessSettings.id });
  log(inserted.length ? 'Business settings: defaults saved' : 'Business settings: already set (kept)');

  await seedPriceBook(db);
  log('Price book: business plans seeded');
  await seedPriceBookFromHousecall(db, { log });

  const result: SeedResult = { settingsCreated: inserted.length > 0, demo: 'not_requested', credentials: [] };
  if (!options.demo) return result;

  const [existing] = await db.select({ id: staffUsers.id }).from(staffUsers).where(eq(staffUsers.email, DEMO_OWNER_EMAIL));
  const demoPassword = options.password ?? DEMO_PASSWORD;
  const credentials = DEMO_STAFF.map((s) => ({ role: s.role, email: s.email, password: demoPassword }));
  if (existing) {
    log('Demo data: already present (kept)');
    return { ...result, demo: 'already_present', credentials };
  }
  const passwordHash = await hashPassword(demoPassword);
  await db.transaction(async (tx) => createDemoData(tx, { passwordHash, now: options.now ?? new Date() }));
  log('Demo data: created');
  return { ...result, demo: 'created', credentials };
}

// ---------------------------------------------------------------------------
// Demo data
// ---------------------------------------------------------------------------

const DEMO_STAFF = [
  { role: 'owner', name: 'Luis Herrera', email: DEMO_OWNER_EMAIL, phone: '+13055550100', language: 'en', color: '#F97316' },
  { role: 'dispatcher', name: 'Ana Morales', email: 'dispatch@demo.iasflorida.com', phone: '+13055550101', language: 'en', color: '#A78BFA' },
  { role: 'technician', name: 'Carlos Ruiz', email: 'carlos@demo.iasflorida.com', phone: '+13055550102', language: 'es', color: '#0EA5E9' },
  { role: 'technician', name: 'Mike Johnson', email: 'mike@demo.iasflorida.com', phone: '+13055550103', language: 'en', color: '#22C55E' },
] as const;

interface DemoEquipment {
  type: EquipmentType;
  name: string;
  brand: string;
  model: string;
  tonnage?: number;
  seer?: number;
  refrigerant?: string;
  filterSize?: string;
  installYear: number;
  location: string;
  /** Floor of a unit inside a building with several floors (3D model). */
  floor?: number;
}

interface DemoCustomer {
  type: CustomerType;
  first?: string;
  last?: string;
  company?: string;
  phone: string;
  language: Language;
  smsConsent: boolean;
  address: { line1: string; city: string; zip: string; county: 'miami_dade' | 'broward'; lat: number; lng: number; accessNotes?: string };
  /** Building in the client app's 3D model (default: house for homes, office for businesses). */
  building?: { shape: BuildingShape; floors: number };
  equipment: DemoEquipment[];
  contacts?: { name: string; role: string; phone: string; email: string; language: Language; canApprove: boolean; isPrimary: boolean }[];
}

const split = (brand: string, model: string, tons: number, year: number, refrigerant = 'R-410A'): DemoEquipment[] => [
  { type: 'condenser', name: 'Outdoor unit', brand, model: `${model}-C`, tonnage: tons, seer: 15, refrigerant, installYear: year, location: 'Side yard' },
  { type: 'air_handler', name: 'Air handler', brand, model: `${model}-AH`, tonnage: tons, refrigerant, filterSize: '20x25x1', installYear: year, location: 'Hall closet' },
];

const DEMO_CUSTOMERS: DemoCustomer[] = [
  { type: 'residential', first: 'María', last: 'Rodríguez', phone: '+13055550110', language: 'en', smsConsent: true, address: { line1: '1420 SW 22nd St', city: 'Miami', zip: '33145', county: 'miami_dade', lat: 25.7505, lng: -80.2201, accessNotes: 'Small dog in the back yard. Gate code 2580.' }, equipment: split('Carrier', '24ACC636', 3, 2016) },
  { type: 'residential', first: 'James', last: 'Carter', phone: '+13055550111', language: 'en', smsConsent: true, address: { line1: '4815 SW 8th St', city: 'Coral Gables', zip: '33134', county: 'miami_dade', lat: 25.7635, lng: -80.2725 }, equipment: [{ type: 'heat_pump', name: 'Heat pump', brand: 'Trane', model: '4TWR4036', tonnage: 3, seer: 14, refrigerant: 'R-22', installYear: 2007, location: 'Back yard' }] },
  { type: 'residential', first: 'Yolanda', last: 'Pérez', phone: '+13055550112', language: 'es', smsConsent: true, address: { line1: '10450 NW 41st St', city: 'Doral', zip: '33178', county: 'miami_dade', lat: 25.8105, lng: -80.3672 }, equipment: split('Lennox', 'ML14XC1', 2.5, 2019) },
  { type: 'residential', first: 'Kevin', last: 'Nguyen', phone: '+13055550113', language: 'en', smsConsent: true, address: { line1: '3200 NE 188th St, Apt 1407', city: 'Aventura', zip: '33180', county: 'miami_dade', lat: 25.9479, lng: -80.1438, accessNotes: 'Check in at the front desk; service elevator in the back.' }, building: { shape: 'condo', floors: 1 }, equipment: [{ type: 'mini_split', name: 'Living room mini split', brand: 'Daikin', model: 'FTX18', tonnage: 1.5, seer: 19, refrigerant: 'R-32', installYear: 2022, location: 'Balcony' }] },
  { type: 'residential', first: 'Roberto', last: 'Gómez', phone: '+13055550114', language: 'es', smsConsent: false, address: { line1: '1855 W 60th St', city: 'Hialeah', zip: '33012', county: 'miami_dade', lat: 25.8762, lng: -80.3236 }, equipment: split('Goodman', 'GSX140361', 3, 2014) },
  { type: 'residential', first: 'Ashley', last: 'Brooks', phone: '+13055550115', language: 'en', smsConsent: true, address: { line1: '6700 SW 112th Ave', city: 'Miami', zip: '33173', county: 'miami_dade', lat: 25.7048, lng: -80.3788 }, equipment: [...split('Rheem', 'RA1648', 4, 2018), { type: 'thermostat', name: 'Thermostat', brand: 'Honeywell', model: 'T6 Pro', installYear: 2018, location: 'Hallway' }] },
  { type: 'residential', first: 'Daniela', last: 'Castillo', phone: '+13055550116', language: 'es', smsConsent: true, address: { line1: '250 Catalonia Ave', city: 'Coral Gables', zip: '33134', county: 'miami_dade', lat: 25.7469, lng: -80.2603 }, equipment: split('Trane', 'XR16', 3.5, 2020, 'R-454B') },
  { type: 'residential', first: 'Michael', last: 'Thompson', phone: '+19545550117', language: 'en', smsConsent: true, address: { line1: '1420 Harrison St', city: 'Hollywood', zip: '33020', county: 'broward', lat: 26.0112, lng: -80.1474 }, equipment: split('Carrier', '25HCE436', 3, 2012) },
  { type: 'residential', first: 'Gabriela', last: 'Fernández', phone: '+19545550118', language: 'es', smsConsent: true, address: { line1: '9800 W Sample Rd', city: 'Coral Springs', zip: '33065', county: 'broward', lat: 26.2711, lng: -80.2627 }, equipment: split('American Standard', 'Silver 14', 2.5, 2017) },
  { type: 'residential', first: 'David', last: 'Goldberg', phone: '+19545550119', language: 'en', smsConsent: true, address: { line1: '2501 E Las Olas Blvd', city: 'Fort Lauderdale', zip: '33301', county: 'broward', lat: 26.1194, lng: -80.1086 }, equipment: [...split('Lennox', 'XC21', 4, 2021, 'R-410A'), { type: 'air_quality', name: 'UV light', brand: 'Lennox', model: 'PureAir S', installYear: 2021, location: 'Attic' }] },
  { type: 'residential', first: 'Carmen', last: 'Díaz', phone: '+13055550120', language: 'es', smsConsent: true, address: { line1: '15300 SW 137th Ave', city: 'Miami', zip: '33177', county: 'miami_dade', lat: 25.6233, lng: -80.4136 }, equipment: [{ type: 'package_unit', name: 'Rooftop package unit', brand: 'Goodman', model: 'GPC1436', tonnage: 3, seer: 14, refrigerant: 'R-410A', installYear: 2015, location: 'Roof' }] },
  { type: 'residential', first: 'Brian', last: 'Wilson', phone: '+19545550121', language: 'en', smsConsent: true, address: { line1: '1700 N University Dr', city: 'Pembroke Pines', zip: '33024', county: 'broward', lat: 26.0239, lng: -80.2506 }, equipment: split('Rheem', 'RA1436', 3, 2010, 'R-22') },
  {
    type: 'commercial',
    company: 'Brickell Bay Office Center',
    phone: '+13055550130',
    language: 'en',
    smsConsent: true,
    address: { line1: '1101 Brickell Ave', city: 'Miami', zip: '33131', county: 'miami_dade', lat: 25.7629, lng: -80.1916, accessNotes: 'Mechanical room B2; badge at security desk. Loading dock on SE 11th St.' },
    building: { shape: 'tower', floors: 12 },
    equipment: [
      { type: 'chiller', name: 'Chiller 1', brand: 'Trane', model: 'RTAC 200', tonnage: 200, refrigerant: 'R-134a', installYear: 2011, location: 'Roof' },
      { type: 'cooling_tower', name: 'Cooling tower', brand: 'BAC', model: 'Series 3000', installYear: 2011, location: 'Roof' },
      { type: 'ahu', name: 'AHU floors 1–6', brand: 'Carrier', model: '39M', installYear: 2011, location: 'Mechanical room B2' },
      { type: 'fan_coil', name: 'Fan coils floor 7', brand: 'Daikin', model: 'FCU-12', installYear: 2018, location: 'Ceiling plenum', floor: 7 },
    ],
    contacts: [
      { name: 'Laura Méndez', role: 'Property manager', phone: '+13055550131', email: 'laura.mendez@example.com', language: 'es', canApprove: true, isPrimary: true },
      { name: 'Tom Reyes', role: 'Building engineer', phone: '+13055550132', email: 'tom.reyes@example.com', language: 'en', canApprove: false, isPrimary: false },
    ],
  },
  {
    type: 'commercial',
    company: 'Doral Medical Plaza',
    phone: '+13055550140',
    language: 'es',
    smsConsent: true,
    address: { line1: '8200 NW 41st St', city: 'Doral', zip: '33166', county: 'miami_dade', lat: 25.8107, lng: -80.3305, accessNotes: 'Roof access through suite 210 (ask reception).' },
    building: { shape: 'office', floors: 2 },
    equipment: [
      { type: 'package_unit', name: 'RTU-1', brand: 'Carrier', model: '48FC', tonnage: 10, refrigerant: 'R-410A', installYear: 2016, location: 'Roof' },
      { type: 'package_unit', name: 'RTU-2', brand: 'Carrier', model: '48FC', tonnage: 10, refrigerant: 'R-410A', installYear: 2016, location: 'Roof' },
    ],
    contacts: [{ name: 'Jorge Álvarez', role: 'Facilities', phone: '+13055550141', email: 'jorge.alvarez@example.com', language: 'es', canApprove: true, isPrimary: true }],
  },
];

interface DemoJob {
  /** Day offset from Monday of the current week (negative = last week). */
  day: number;
  start: string;
  hours: number;
  customer: number;
  techs: number[];
  type: JobType;
  summary: string;
  emergency?: boolean;
  canceled?: boolean;
  workSummary?: string;
}

const DEMO_JOBS: DemoJob[] = [
  { day: -4, start: '09:00', hours: 2, customer: 0, techs: [0], type: 'maintenance', summary: 'Deep Freeze maintenance visit', workSummary: 'Cleaned coils and drain, replaced filter, checked charge. System running well.' },
  { day: -3, start: '13:00', hours: 2, customer: 7, techs: [1], type: 'service_call', summary: 'AC not cooling, ice on lines', workSummary: 'Replaced failed run capacitor and cleared frozen coil. Cooling normally.' },
  { day: 0, start: '08:00', hours: 2, customer: 2, techs: [0], type: 'maintenance', summary: 'Spring tune-up' },
  { day: 0, start: '10:30', hours: 1.5, customer: 5, techs: [1], type: 'service_call', summary: 'Thermostat blank, no cooling' },
  { day: 0, start: '14:00', hours: 3, customer: 12, techs: [0, 1], type: 'commercial_maintenance', summary: 'Quarterly PM: chiller and cooling tower' },
  { day: 1, start: '08:00', hours: 2, customer: 1, techs: [0], type: 'estimate_visit', summary: 'Quote for heat pump replacement' },
  { day: 1, start: '10:00', hours: 2, customer: 3, techs: [1], type: 'service_call', summary: 'Water dripping from mini split' },
  { day: 1, start: '13:00', hours: 2, customer: 6, techs: [0], type: 'service_call', summary: 'Loud noise from outdoor unit' },
  { day: 1, start: '15:00', hours: 2, customer: 8, techs: [1], type: 'maintenance', summary: 'Annual maintenance' },
  { day: 2, start: '08:00', hours: 4, customer: 4, techs: [0, 1], type: 'installation', summary: 'Replace condenser fan motor' },
  { day: 2, start: '13:00', hours: 2, customer: 9, techs: [1], type: 'service_call', summary: 'Weak airflow upstairs', canceled: true },
  { day: 2, start: '19:30', hours: 1.5, customer: 10, techs: [0], type: 'emergency', summary: 'No cooling, elderly resident', emergency: true },
  { day: 3, start: '09:00', hours: 3, customer: 13, techs: [1], type: 'commercial_maintenance', summary: 'Rooftop units PM' },
  { day: 3, start: '13:00', hours: 2, customer: 11, techs: [0], type: 'service_call', summary: 'Breaker trips when AC starts' },
  { day: 4, start: '08:00', hours: 2, customer: 0, techs: [1], type: 'service_call', summary: 'Musty smell from vents' },
  { day: 4, start: '10:30', hours: 2, customer: 7, techs: [0], type: 'maintenance', summary: 'Follow-up check after capacitor replacement' },
  { day: 5, start: '09:00', hours: 2, customer: 9, techs: [1], type: 'service_call', summary: 'Weak airflow upstairs (rebooked)' },
];

async function createDemoData(tx: DbOrTx, options: { passwordHash: string; now: Date }): Promise<void> {
  const { now } = options;
  const settings: BusinessSettings = await getSettings(tx);
  const tz = settings.timezone;
  const today = toLocal(now, tz);
  const monday = addDaysToDate(today.date, -((today.weekday + 6) % 7));
  const at = (day: number, clock: string) => localTimeToInstant(addDaysToDate(monday, day), Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5)), tz);
  const daysAgo = (n: number) => new Date(now.getTime() - n * 24 * 3600_000);

  // Staff
  const staff = await tx
    .insert(staffUsers)
    .values(
      DEMO_STAFF.map((s) => ({
        email: s.email,
        name: s.name,
        phone: s.phone,
        role: s.role,
        language: s.language,
        color: s.color,
        passwordHash: options.passwordHash,
        passwordChangedAt: now,
      })),
    )
    .returning();
  const [owner, dispatcher, ...techs] = staff as [typeof staff[0], typeof staff[0], ...typeof staff];

  // Customers, properties, equipment, contacts
  const created: { id: string; propertyId: string; type: CustomerType; equipmentIds: string[]; firstName: string | null }[] = [];
  for (const [i, d] of DEMO_CUSTOMERS.entries()) {
    const displayName = d.company ?? `${d.first} ${d.last}`;
    const [c] = await tx
      .insert(customers)
      .values({
        type: d.type,
        displayName,
        companyName: d.company ?? null,
        firstName: d.first ?? null,
        lastName: d.last ?? null,
        phone: d.phone,
        email: `${(d.company ?? `${d.first}.${d.last}`).normalize('NFD').replace(/[^A-Za-z.]/g, '').toLowerCase()}@example.com`,
        language: d.language,
        smsConsent: d.smsConsent,
        smsConsentAt: d.smsConsent ? daysAgo(200 - i) : null,
        smsConsentSource: d.smsConsent ? 'office_phone' : null,
        externalRef: `demo:${i + 1}`,
        createdById: dispatcher.id,
      })
      .returning();
    const [p] = await tx
      .insert(properties)
      .values({
        customerId: c!.id,
        label: d.type === 'commercial' ? 'Main building' : 'Home',
        line1: d.address.line1,
        city: d.address.city,
        zip: d.address.zip,
        county: d.address.county,
        latitude: d.address.lat,
        longitude: d.address.lng,
        accessNotes: d.address.accessNotes ?? null,
        isBilling: true,
        buildingShape: d.building?.shape ?? null,
        floors: d.building?.floors ?? 1,
      })
      .returning();
    const eq_ = await tx
      .insert(equipment)
      .values(
        d.equipment.map((e, n) => ({
          propertyId: p!.id,
          type: e.type,
          name: e.name,
          brand: e.brand,
          model: e.model,
          serial: `${e.brand.slice(0, 2).toUpperCase()}${e.installYear}${String(1000 + i * 10 + n)}`,
          tonnage: e.tonnage ?? null,
          seer: e.seer ?? null,
          refrigerant: e.refrigerant ?? null,
          filterSize: e.filterSize ?? null,
          installDate: `${e.installYear}-06-15`,
          location: e.location,
          floor: e.floor ?? null,
        })),
      )
      .returning({ id: equipment.id });
    if (d.contacts?.length) {
      await tx.insert(customerContacts).values(
        d.contacts.map((ct) => ({ customerId: c!.id, ...ct, smsConsent: true, smsConsentAt: daysAgo(150) })),
      );
    }
    created.push({ id: c!.id, propertyId: p!.id, type: d.type, equipmentIds: eq_.map((e) => e.id), firstName: d.first ?? null });
  }

  // Client app accounts: one approved, one waiting for approval.
  await tx.insert(portalUsers).values([
    { customerId: created[0]!.id, status: 'active', name: 'María Rodríguez', phone: '+13055550110', email: 'maria.rodriguez@example.com', language: 'en', smsConsent: true, smsConsentAt: daysAgo(120), approvedById: dispatcher.id, approvedAt: daysAgo(120) },
    { customerId: null, status: 'pending', name: 'Patricia Morales', phone: '+13055550150', email: 'patricia.morales@example.com', language: 'en', smsConsent: true, smsConsentAt: daysAgo(0), signupDetails: '7730 SW 52nd Ave, Miami 33143' },
  ]);

  // Service requests from the client app.
  await tx.insert(serviceRequests).values([
    { customerId: created[0]!.id, propertyId: created[0]!.propertyId, kind: 'repair', description: 'The AC in the main bedroom is blowing warm air since last night.', preferredTimes: 'Any morning this week' },
    { customerId: created[6]!.id, propertyId: created[6]!.propertyId, kind: 'estimate', description: 'Quote to add a mini split in the garage office.', preferredTimes: 'Saturday' },
  ]);

  // Jobs: status follows the clock so the week always looks real.
  const jobIds: string[] = [];
  for (const j of DEMO_JOBS) {
    const start = at(j.day, j.start);
    const end = new Date(start.getTime() + j.hours * 3600_000);
    const customer = created[j.customer]!;
    let status: JobStatus = 'scheduled';
    if (j.canceled) status = 'canceled';
    else if (end <= now) status = 'completed';
    else if (start <= now) status = 'in_progress';
    else if (start.getTime() - now.getTime() <= 45 * 60_000) status = 'en_route';
    const enRouteAt = status === 'scheduled' || status === 'canceled' ? null : new Date(Math.min(start.getTime() - 25 * 60_000, now.getTime()));
    const [job] = await tx
      .insert(jobs)
      .values({
        customerId: customer.id,
        propertyId: customer.propertyId,
        type: j.type,
        status,
        summary: j.summary,
        description: j.emergency ? 'Customer called after hours. Unit not running at all.' : null,
        scheduledStart: start,
        scheduledEnd: end,
        estimatedMinutes: Math.round(j.hours * 60),
        diagnosticVisit: j.type === 'service_call' || j.type === 'emergency' || j.type === 'estimate_visit',
        emergency: j.emergency ?? false,
        afterHours: j.emergency ?? false,
        enRouteAt,
        startedAt: status === 'in_progress' || status === 'completed' ? start : null,
        completedAt: status === 'completed' ? end : null,
        canceledAt: status === 'canceled' ? daysAgo(1) : null,
        cancelReason: status === 'canceled' ? 'Customer will be traveling; rebooked for Saturday.' : null,
        workSummary: status === 'completed' ? (j.workSummary ?? 'Inspected system, cleaned filters and drain line. Running normally.') : null,
        createdById: dispatcher.id,
      })
      .returning();
    jobIds.push(job!.id);
    await tx.insert(jobAssignments).values(
      j.techs.map((t, n) => ({ jobId: job!.id, staffUserId: techs[t]!.id, isLead: n === 0, assignedById: dispatcher.id })),
    );
    const events: (typeof jobEvents.$inferInsert)[] = [
      { jobId: job!.id, type: 'created', staffUserId: dispatcher.id, at: new Date(start.getTime() - 3 * 24 * 3600_000) },
      { jobId: job!.id, type: 'scheduled', staffUserId: dispatcher.id, at: new Date(start.getTime() - 3 * 24 * 3600_000 + 60_000) },
    ];
    if (enRouteAt) events.push({ jobId: job!.id, type: 'en_route', staffUserId: techs[j.techs[0]!]!.id, at: enRouteAt });
    if (status === 'in_progress' || status === 'completed') events.push({ jobId: job!.id, type: 'started', staffUserId: techs[j.techs[0]!]!.id, at: start });
    if (status === 'completed') events.push({ jobId: job!.id, type: 'completed', staffUserId: techs[j.techs[0]!]!.id, at: end });
    if (status === 'canceled') events.push({ jobId: job!.id, type: 'canceled', staffUserId: dispatcher.id, at: daysAgo(1), note: 'Customer traveling' });
    await tx.insert(jobEvents).values(events);
  }

  // Estimates: a draft and a sent one with three options.
  const [draft] = await tx
    .insert(estimates)
    .values({ customerId: created[4]!.id, propertyId: created[4]!.propertyId, jobId: jobIds[9] ?? null, title: 'Replace condenser fan motor', message: 'Includes motor, capacitor and labor. 1-year parts and labor warranty.', createdById: techs[0]!.id })
    .returning();
  const [draftOpt] = await tx.insert(estimateOptions).values({ estimateId: draft!.id, name: 'Repair', recommended: true }).returning();
  await tx.insert(estimateLines).values([
    { optionId: draftOpt!.id, kind: 'material', description: 'Condenser fan motor 1/4 HP, 825 RPM', quantity: 1, unitPriceCents: 38_500, unitCostCents: 14_200, taxable: true },
    { optionId: draftOpt!.id, kind: 'material', description: 'Run capacitor 5 µF', quantity: 1, unitPriceCents: 8_900, unitCostCents: 1_800, taxable: true, sortOrder: 1 },
    { optionId: draftOpt!.id, kind: 'labor', description: 'Labor', quantity: 1.5, unitPriceCents: 12_500, unitCostCents: 4_500, sortOrder: 2 },
  ]);

  const [sent] = await tx
    .insert(estimates)
    .values({
      customerId: created[1]!.id,
      propertyId: created[1]!.propertyId,
      jobId: jobIds[5] ?? null,
      status: 'sent',
      title: 'Heat pump replacement (R-22 system, 2007)',
      message: 'Your current system uses R-22, which is no longer produced. Choose the option that fits you best.',
      sentAt: daysAgo(1),
      validUntil: new Date(now.getTime() + settings.estimateValidityDays * 24 * 3600_000),
      createdById: techs[0]!.id,
    })
    .returning();
  const tiers = [
    { name: 'Good: 14.3 SEER2 heat pump', price: 785_000, cost: 420_000 },
    { name: 'Better: 15.2 SEER2 two-stage', price: 945_000, cost: 515_000, recommended: true },
    { name: 'Best: 17 SEER2 variable speed', price: 1_265_000, cost: 690_000 },
  ];
  for (const [n, tier] of tiers.entries()) {
    const [opt] = await tx
      .insert(estimateOptions)
      .values({ estimateId: sent!.id, name: tier.name, recommended: tier.recommended ?? false, sortOrder: n, description: '3-ton system, new air handler, line set flush, permit and haul-away included.' })
      .returning();
    await tx.insert(estimateLines).values([
      { optionId: opt!.id, kind: 'equipment', description: tier.name, quantity: 1, unitPriceCents: tier.price, unitCostCents: tier.cost, taxable: true },
      { optionId: opt!.id, kind: 'service', description: 'Permit, installation and haul-away', quantity: 1, unitPriceCents: 95_000, unitCostCents: 30_000, sortOrder: 1 },
    ]);
  }

  // Invoices for last week's completed visits: one paid, one open.
  const invoiceFor = async (jobIndex: number, customerIndex: number, lines: PricingLineInput[], paid: boolean) => {
    const customer = created[customerIndex]!;
    const issuedAt = at(DEMO_JOBS[jobIndex]!.day, '17:00');
    const priced = priceInvoice(
      lines,
      {
        customerType: customer.type,
        membership: customerIndex === 0 ? { plan: 'deep_freeze', status: 'active', startedAt: daysAgo(120) } : null,
        diagnosticVisit: DEMO_JOBS[jobIndex]!.type === 'service_call',
        workApprovedAndCompleted: true,
        afterHours: false,
        emergency: false,
        serviceDate: issuedAt,
      },
      settings,
    );
    const [inv] = await tx
      .insert(invoices)
      .values({ customerId: customer.id, propertyId: customer.propertyId, jobId: jobIds[jobIndex] ?? null, status: 'draft', createdById: dispatcher.id })
      .returning();
    await tx.insert(invoiceLines).values(
      priced.lines.map((l, n) => ({
        invoiceId: inv!.id,
        kind: l.kind,
        description: l.description,
        quantity: l.quantity,
        unitPriceCents: l.unitPriceCents,
        unitCostCents: l.unitCostCents,
        amountCents: l.amountCents,
        taxableAmountCents: l.taxableAmountCents,
        taxable: l.taxable,
        automatic: l.automatic,
        sortOrder: n,
      })),
    );
    await tx
      .update(invoices)
      .set({
        status: paid ? 'paid' : 'open',
        issuedAt,
        dueAt: new Date(issuedAt.getTime() + 15 * 24 * 3600_000),
        paidAt: paid ? new Date(issuedAt.getTime() + 3600_000) : null,
        itemsCents: priced.itemsCents,
        feesCents: priced.feesCents,
        discountCents: priced.discountCents,
        taxableBaseCents: priced.taxableBaseCents,
        taxRateBps: settings.salesTaxRateBps,
        taxCents: priced.taxCents,
        totalCents: priced.totalCents,
        amountPaidCents: paid ? priced.totalCents : 0,
        costCents: priced.costCents,
        appliedRules: priced.appliedRules,
      })
      .where(eq(invoices.id, inv!.id));
    if (paid) {
      await tx.insert(payments).values({
        invoiceId: inv!.id,
        customerId: customer.id,
        method: 'card',
        channel: 'team',
        methodBrand: 'visa',
        methodLast4: '4242',
        status: 'succeeded',
        amountCents: priced.totalCents,
        receivedById: techs[0]!.id,
        receivedAt: new Date(issuedAt.getTime() + 3600_000),
      });
    }
  };
  await invoiceFor(0, 0, [{ kind: 'material', description: 'Pleated filter 20x25x1', quantity: 1, unitPriceCents: 2_500, unitCostCents: 800, taxable: true, memberDiscountEligible: true }], true);
  await invoiceFor(
    1,
    7,
    [
      { kind: 'material', description: 'Run capacitor 45/5 µF', quantity: 1, unitPriceCents: 18_500, unitCostCents: 2_200, taxable: true, memberDiscountEligible: true },
      { kind: 'labor', description: 'Thaw and clean evaporator coil', quantity: 1, unitPriceCents: 14_500, unitCostCents: 4_000, taxable: false, memberDiscountEligible: true },
    ],
    false,
  );

  // Memberships: Deep Freeze (María) and Glacier (Brickell Bay Office Center). The visits follow the plan
  // cadence exactly as the generator (ensureVisitSchedule) would create them, so the daily worker adds
  // nothing odd: Deep Freeze starts 2 months before last Thursday's tune-up (first visit after the third
  // payment, then every 6 months); Glacier started a year before this week's quarterly PM (every 3 months).
  const horizon = addMonths(today.date, VISIT_HORIZON_MONTHS);
  const dfFirstVisit = addDaysToDate(monday, DEMO_JOBS[0]!.day);
  const dfStartDate = addMonths(dfFirstVisit, -(DEEP_FREEZE_FIRST_VISIT_AFTER_PAYMENTS - 1));
  const dfDone = firstVisitDue('deep_freeze', dfStartDate, settings.deepFreezeVisitsPerYear);
  const dfNext = nextVisitDates({
    anchor: dfDone,
    existing: [dfDone],
    today: today.date,
    intervalMonths: visitIntervalMonths(settings.deepFreezeVisitsPerYear),
    horizon,
  });
  const [deepFreeze] = await tx
    .insert(memberships)
    .values({
      customerId: created[0]!.id,
      propertyId: created[0]!.propertyId,
      plan: 'deep_freeze',
      status: 'active',
      priceCents: settings.deepFreezeMonthlyCents,
      billingInterval: 'month',
      visitsPerYear: settings.deepFreezeVisitsPerYear,
      startedAt: localTimeToInstant(dfStartDate, 10 * 60, tz),
      currentPeriodEnd: new Date(now.getTime() + 20 * 24 * 3600_000),
      nextMaintenanceDue: dfNext[0] ?? null,
      lastMaintenanceAt: at(DEMO_JOBS[0]!.day, '11:00'),
      createdById: dispatcher.id,
    })
    .returning();
  await tx.insert(membershipVisits).values([
    { membershipId: deepFreeze!.id, dueDate: dfDone, jobId: jobIds[0] ?? null, completedAt: at(DEMO_JOBS[0]!.day, '11:00') },
    ...dfNext.map((dueDate) => ({ membershipId: deepFreeze!.id, dueDate })),
  ]);

  const glacierInterval = visitIntervalMonths(settings.glacierVisitsPerYear);
  const glacierThisVisit = addDaysToDate(monday, DEMO_JOBS[4]!.day);
  const glacierStartDate = addMonths(glacierThisVisit, -12);
  const glacierFirstVisit = firstVisitDue('glacier', glacierStartDate, settings.glacierVisitsPerYear);
  const glacierPast = [0, 1, 2].map((k) => addMonths(glacierFirstVisit, k * glacierInterval)).filter((d) => d < glacierThisVisit);
  const glacierExisting = [...glacierPast, glacierThisVisit];
  const glacierNext = nextVisitDates({
    anchor: glacierFirstVisit,
    existing: glacierExisting,
    today: today.date,
    intervalMonths: glacierInterval,
    horizon,
  });
  const lastGlacierVisit = glacierPast[glacierPast.length - 1];
  const [glacier] = await tx
    .insert(memberships)
    .values({
      customerId: created[12]!.id,
      propertyId: created[12]!.propertyId,
      plan: 'glacier',
      status: 'active',
      priceCents: 180_000,
      billingInterval: 'quarter',
      visitsPerYear: settings.glacierVisitsPerYear,
      startedAt: localTimeToInstant(glacierStartDate, 10 * 60, tz),
      agreementNotes: 'Quarterly preventive maintenance: 1 chiller, 1 cooling tower, AHUs floors 1–6, fan coils floor 7. 4-hour emergency response, 7 AM–10 PM.',
      nextMaintenanceDue: glacierThisVisit,
      lastMaintenanceAt: lastGlacierVisit ? localTimeToInstant(lastGlacierVisit, 11 * 60, tz) : null,
      createdById: owner.id,
    })
    .returning();
  await tx.insert(membershipVisits).values([
    ...glacierPast.map((dueDate) => ({ membershipId: glacier!.id, dueDate, completedAt: localTimeToInstant(dueDate, 11 * 60, tz) })),
    { membershipId: glacier!.id, dueDate: glacierThisVisit, jobId: jobIds[4] ?? null },
    ...glacierNext.map((dueDate) => ({ membershipId: glacier!.id, dueDate })),
  ]);
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const demo = ['true', '1'].includes(process.env.SEED_DEMO ?? '');
  const handle = createDb(url, { max: 2 });
  try {
    const customPassword = process.env.SEED_DEMO_PASSWORD?.trim() || undefined;
    const result = await seed(handle.db, {
      demo,
      nodeEnv: process.env.NODE_ENV,
      ...(customPassword ? { password: customPassword } : {}),
      log: (line) => console.log(line),
    });
    if (result.credentials.length) {
      console.log('\nDemo sign-in (development only; owner and dispatcher set up two-step verification at first sign-in):');
      // A password that came from the environment is never echoed.
      for (const c of result.credentials) console.log(`  ${c.role.padEnd(11)} ${c.email.padEnd(32)} ${customPassword ? '(SEED_DEMO_PASSWORD)' : c.password}`);
    }
    if (!demo) console.log('\nCreate the first owner with: npm run create-owner -w @ias/api -- --email you@iasflorida.com --name "Your Name"');
  } finally {
    await handle.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((err: unknown) => {
    console.error((err as Error).message);
    process.exit(1);
  });
}
