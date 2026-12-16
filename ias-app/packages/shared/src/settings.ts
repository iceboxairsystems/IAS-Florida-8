/**
 * Business rules the owner can change from Settings. The API stores the live
 * values in the `business_settings` table; these are the defaults used on a
 * fresh install and in tests.
 *
 * Sources: the client's specification (Nov 2026) and the public website's
 * Terms, Plans and FAQ pages. Where the two disagree the specification wins and
 * the difference is listed in docs/POR-CONFIRMAR.md.
 */

/** Opening hours for one weekday in 24h "HH:MM" local time, or null when closed. */
export interface DayHours {
  open: string;
  close: string;
}

/** Index 0 = Sunday ... 6 = Saturday, like Date#getDay(). */
export type WeeklyHours = [
  DayHours | null,
  DayHours | null,
  DayHours | null,
  DayHours | null,
  DayHours | null,
  DayHours | null,
  DayHours | null,
];

export interface BusinessSettings {
  /** IANA time zone used for every business-hours decision. */
  timezone: string;
  /** Sales tax in basis points (700 = 7.00%). Miami-Dade and Broward are both 7%. */
  salesTaxRateBps: number;
  /** Residential diagnostic visit, before tax. $99 + 7% = $105.93. */
  diagnosticFeeCents: number;
  diagnosticFeeTaxable: boolean;
  /** Added to visits outside `regularHours`. */
  afterHoursFeeCents: number;
  afterHoursFeeTaxable: boolean;
  /**
   * Commercial diagnostic visit, before tax (Housecall Pro price list: $450).
   * Not applied automatically yet: commercial work is priced by the written agreement.
   */
  commercialDiagnosticFeeCents: number;
  /** Commercial emergency (after-hours) diagnostic visit, before tax (Housecall Pro price list: $600). */
  commercialEmergencyDiagnosticFeeCents: number;
  /** Deep Freeze repair discount in basis points (1000 = 10%). */
  memberRepairDiscountBps: number;
  /** Deep Freeze members skip the after-hours fee on emergencies once the membership is this many days old. */
  memberAfterHoursWaiverAfterDays: number;
  /** Hours that count as regular for the after-hours fee. */
  regularHours: WeeklyHours;
  /** Hours the office answers and schedules. */
  officeHours: WeeklyHours;
  /** First emergency dispatch of the day, "HH:MM". Not in the specification yet: see docs/POR-CONFIRMAR.md. */
  emergencyDispatchFrom: string;
  /** Last emergency dispatch of the day, "HH:MM". */
  emergencyDispatchUntil: string;
  /** Dates (YYYY-MM-DD, local) treated as after hours all day. */
  holidays: string[];
  /** Days an estimate stays valid after it is sent. */
  estimateValidityDays: number;
  /** Days of unpaid membership before member benefits pause. */
  membershipGraceDays: number;
  deepFreezeMonthlyCents: number;
  /** Deep Freeze: monthly price of each additional system beyond the first ($25 on the website). */
  deepFreezeExtraSystemMonthlyCents: number;
  deepFreezeVisitsPerYear: number;
  glacierVisitsPerYear: number;
  /** Default arrival window offered when booking, in minutes. */
  defaultArrivalWindowMinutes: number;
}

const weekdays = (open: string, close: string): DayHours => ({ open, close });

export const DEFAULT_SETTINGS: BusinessSettings = {
  timezone: 'America/New_York',
  salesTaxRateBps: 700,
  diagnosticFeeCents: 9900,
  diagnosticFeeTaxable: true,
  afterHoursFeeCents: 17500,
  afterHoursFeeTaxable: false,
  commercialDiagnosticFeeCents: 45000,
  commercialEmergencyDiagnosticFeeCents: 60000,
  memberRepairDiscountBps: 1000,
  memberAfterHoursWaiverAfterDays: 30,
  regularHours: [
    null,
    weekdays('08:00', '17:00'),
    weekdays('08:00', '17:00'),
    weekdays('08:00', '17:00'),
    weekdays('08:00', '17:00'),
    weekdays('08:00', '17:00'),
    null,
  ],
  officeHours: [
    null,
    weekdays('08:00', '17:00'),
    weekdays('08:00', '17:00'),
    weekdays('08:00', '17:00'),
    weekdays('08:00', '17:00'),
    weekdays('08:00', '17:00'),
    weekdays('08:00', '15:00'),
  ],
  emergencyDispatchFrom: '07:00',
  emergencyDispatchUntil: '22:00',
  holidays: [],
  estimateValidityDays: 30,
  membershipGraceDays: 2,
  deepFreezeMonthlyCents: 4900,
  deepFreezeExtraSystemMonthlyCents: 2500,
  deepFreezeVisitsPerYear: 2,
  glacierVisitsPerYear: 4,
  defaultArrivalWindowMinutes: 120,
};
