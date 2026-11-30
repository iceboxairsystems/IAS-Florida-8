/**
 * API contract: dashboard (home screen of the team app).
 *
 * GET /team/dashboard returns the office view for the owner and the
 * dispatcher, and the technician view for technicians. "Today" is the
 * business's local day (America/New_York).
 */
import type { EstimateStatus, JobStatus, ServiceRequestKind } from '../enums';
import type { JobSummaryDto } from './jobs';

/** Order in which the office dashboard lists today's job groups. */
export const DASHBOARD_STATUS_ORDER = [
  'in_progress',
  'en_route',
  'scheduled',
  'completed',
  'canceled',
] as const satisfies readonly JobStatus[];

export interface DashboardJobGroupDto {
  status: JobStatus;
  jobs: JobSummaryDto[];
}

export interface DashboardServiceRequestDto {
  id: string;
  customerId: string;
  customerName: string;
  kind: ServiceRequestKind;
  /** First 200 characters of what the customer wrote. */
  description: string;
  createdAt: string;
}

export interface DashboardRegistrationDto {
  id: string;
  name: string;
  createdAt: string;
}

export interface DashboardEstimateDto {
  id: string;
  number: number;
  /** "E-1001" */
  displayNumber: string;
  title: string;
  status: EstimateStatus;
  customerId: string;
  customerName: string;
  sentAt: string | null;
}

export interface OfficeDashboardDto {
  kind: 'office';
  /** Local date, YYYY-MM-DD. */
  date: string;
  timezone: string;
  today: {
    total: number;
    groups: DashboardJobGroupDto[];
  };
  /** Open jobs without a date yet (oldest first, up to 10 listed). */
  unscheduled: { count: number; jobs: JobSummaryDto[] };
  /** Scheduled or under-way jobs with no technician (soonest first, up to 10 listed). */
  unassigned: { count: number; jobs: JobSummaryDto[] };
  /** Visit requests from the client app waiting for the office. */
  serviceRequests: { newCount: number; latest: DashboardServiceRequestDto[] };
  /** Client-app sign-ups waiting for approval. */
  pendingRegistrations: { count: number; latest: DashboardRegistrationDto[] };
  /** Estimates sent or viewed, waiting for the customer's answer. */
  estimatesAwaitingCustomer: { count: number; latest: DashboardEstimateDto[] };
  /** Open and partially paid invoices. */
  unpaidInvoices: { count: number; balanceCents: number };
  /** Owner only (null for the dispatcher): money collected, net of refunds. */
  payments: { collectedTodayCents: number; collectedThisMonthCents: number } | null;
}

export interface TechnicianDashboardDto {
  kind: 'technician';
  date: string;
  timezone: string;
  /** The technician's jobs today, in window order. */
  todayJobs: JobSummaryDto[];
  /** The job under way, or else the next scheduled one (today or later). */
  nextJob: JobSummaryDto | null;
}

export type DashboardDto = OfficeDashboardDto | TechnicianDashboardDto;
