import type {
  EquipmentStatus,
  EstimateStatus,
  FindingResult,
  InvoiceStatus,
  JobStatus,
  MembershipStatus,
  PaymentStatus,
  PortalUserStatus,
  ServiceRequestStatus,
} from '@ias/shared';
import type { UiStringKey } from '../i18n/strings';
import type { Tone } from '../lib/tones';
import { useT } from '../providers/I18nProvider';
import { Badge } from './Badge';

/** Every status family that has a pill, mapped to its @ias/shared enum. */
export interface StatusKinds {
  job: JobStatus;
  estimate: EstimateStatus;
  invoice: InvoiceStatus;
  payment: PaymentStatus;
  membership: MembershipStatus;
  serviceRequest: ServiceRequestStatus;
  portalUser: PortalUserStatus;
  equipment: EquipmentStatus;
  finding: FindingResult;
}

export type StatusKind = keyof StatusKinds;

interface StatusStyle {
  tone: Tone;
  /** Animated dot for "something is happening now". */
  live?: boolean;
}

/**
 * The single source of truth for status colors. Same meaning → same color everywhere:
 * success = done/paid/approved · accent = work happening now · primary = booked/sent ·
 * violet = in transit/viewed · warning = needs attention · danger = failed/declined/overdue ·
 * neutral = draft/canceled/void.
 */
export const STATUS_STYLES: { [K in StatusKind]: Record<StatusKinds[K], StatusStyle> } = {
  job: {
    unscheduled: { tone: 'warning' },
    scheduled: { tone: 'primary' },
    en_route: { tone: 'violet', live: true },
    in_progress: { tone: 'accent', live: true },
    completed: { tone: 'success' },
    canceled: { tone: 'neutral' },
  },
  estimate: {
    draft: { tone: 'neutral' },
    sent: { tone: 'primary' },
    viewed: { tone: 'violet' },
    approved: { tone: 'success' },
    declined: { tone: 'danger' },
    expired: { tone: 'warning' },
    void: { tone: 'neutral' },
  },
  invoice: {
    draft: { tone: 'neutral' },
    open: { tone: 'primary' },
    partially_paid: { tone: 'warning' },
    paid: { tone: 'success' },
    void: { tone: 'neutral' },
  },
  payment: {
    pending: { tone: 'neutral' },
    processing: { tone: 'primary', live: true },
    succeeded: { tone: 'success' },
    failed: { tone: 'danger' },
    refunded: { tone: 'violet' },
    canceled: { tone: 'neutral' },
  },
  membership: {
    pending: { tone: 'neutral' },
    active: { tone: 'success' },
    past_due: { tone: 'danger' },
    paused: { tone: 'warning' },
    canceled: { tone: 'neutral' },
  },
  serviceRequest: {
    new: { tone: 'accent', live: true },
    scheduled: { tone: 'primary' },
    declined: { tone: 'neutral' },
    canceled: { tone: 'neutral' },
  },
  portalUser: {
    pending: { tone: 'warning' },
    active: { tone: 'success' },
    rejected: { tone: 'danger' },
    disabled: { tone: 'neutral' },
    deleted: { tone: 'neutral' },
  },
  equipment: {
    active: { tone: 'success' },
    retired: { tone: 'neutral' },
  },
  finding: {
    ok: { tone: 'success' },
    attention: { tone: 'warning' },
    repair: { tone: 'danger' },
  },
};

export function getStatusStyle<K extends StatusKind>(kind: K, status: StatusKinds[K]): StatusStyle {
  const map = STATUS_STYLES[kind] as Record<string, StatusStyle>;
  return map[status as string] ?? { tone: 'neutral' };
}

export function getStatusTone<K extends StatusKind>(kind: K, status: StatusKinds[K]): Tone {
  return getStatusStyle(kind, status).tone;
}

/** i18n key of a status label, e.g. statusLabelKey('job', 'en_route') → "status.job.en_route". */
export function statusLabelKey<K extends StatusKind>(kind: K, status: StatusKinds[K]): UiStringKey {
  return `status.${kind}.${String(status)}` as UiStringKey;
}

type StatusPillUnion = { [K in StatusKind]: { kind: K; status: StatusKinds[K] } }[StatusKind];

export type StatusPillProps = StatusPillUnion & {
  size?: 'sm' | 'md';
  /** Override the label (keeps the color). */
  label?: string;
  className?: string;
};

/** Colored, bilingual pill for job / estimate / invoice / payment / membership… statuses. */
export function StatusPill({ kind, status, size = 'md', label, className }: StatusPillProps) {
  const t = useT();
  const style = getStatusStyle(kind, status as never);
  return (
    <Badge tone={style.tone} size={size} dot={style.live ? 'pulse' : true} className={className} data-status={status}>
      {label ?? t(statusLabelKey(kind, status as never))}
    </Badge>
  );
}
