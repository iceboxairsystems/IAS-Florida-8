/**
 * Response mappers for the dashboard. Job summaries come already mapped by
 * the jobs module (toJobSummaryDto); everything else is mapped here.
 */
import {
  DASHBOARD_STATUS_ORDER,
  type DashboardEstimateDto,
  type DashboardRegistrationDto,
  type DashboardServiceRequestDto,
  type EstimateStatus,
  type JobSummaryDto,
  type OfficeDashboardDto,
  type ServiceRequestKind,
  type TechnicianDashboardDto,
} from '@ias/shared';
import type { OfficeDashboardData, TechnicianDashboardData } from './service';

const DESCRIPTION_PREVIEW = 200;

function preview(text: string): string {
  return text.length > DESCRIPTION_PREVIEW ? `${text.slice(0, DESCRIPTION_PREVIEW - 1)}…` : text;
}

export function toDashboardServiceRequestDto(
  r: OfficeDashboardData['serviceRequests']['latest'][number],
): DashboardServiceRequestDto {
  return {
    id: r.id,
    customerId: r.customerId,
    customerName: r.customerName,
    kind: r.kind as ServiceRequestKind,
    description: preview(r.description),
    createdAt: r.createdAt.toISOString(),
  };
}

export function toDashboardRegistrationDto(
  r: OfficeDashboardData['pendingRegistrations']['latest'][number],
): DashboardRegistrationDto {
  return { id: r.id, name: r.name, createdAt: r.createdAt.toISOString() };
}

export function toDashboardEstimateDto(
  e: OfficeDashboardData['estimatesAwaitingCustomer']['latest'][number],
): DashboardEstimateDto {
  return {
    id: e.id,
    number: e.number,
    displayNumber: `E-${e.number}`,
    title: e.title,
    status: e.status as EstimateStatus,
    customerId: e.customerId,
    customerName: e.customerName,
    sentAt: e.sentAt ? e.sentAt.toISOString() : null,
  };
}

/** Today's jobs in DASHBOARD_STATUS_ORDER groups (every group present, possibly empty). */
export function groupByStatus(list: JobSummaryDto[]): OfficeDashboardDto['today']['groups'] {
  return DASHBOARD_STATUS_ORDER.map((status) => ({
    status,
    jobs: list.filter((j) => j.status === status),
  }));
}

export function toOfficeDashboardDto(d: OfficeDashboardData): OfficeDashboardDto {
  return {
    kind: 'office',
    date: d.date,
    timezone: d.timezone,
    today: { total: d.todayJobs.length, groups: groupByStatus(d.todayJobs) },
    unscheduled: d.unscheduled,
    unassigned: d.unassigned,
    serviceRequests: {
      newCount: d.serviceRequests.newCount,
      latest: d.serviceRequests.latest.map(toDashboardServiceRequestDto),
    },
    pendingRegistrations: {
      count: d.pendingRegistrations.count,
      latest: d.pendingRegistrations.latest.map(toDashboardRegistrationDto),
    },
    estimatesAwaitingCustomer: {
      count: d.estimatesAwaitingCustomer.count,
      latest: d.estimatesAwaitingCustomer.latest.map(toDashboardEstimateDto),
    },
    unpaidInvoices: d.unpaidInvoices,
    payments: d.payments,
  };
}

export function toTechnicianDashboardDto(d: TechnicianDashboardData): TechnicianDashboardDto {
  return {
    kind: 'technician',
    date: d.date,
    timezone: d.timezone,
    todayJobs: d.todayJobs,
    nextJob: d.nextJob,
  };
}
