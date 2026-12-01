import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  EQUIPMENT_STATUSES,
  ESTIMATE_STATUSES,
  FINDING_RESULTS,
  INVOICE_STATUSES,
  JOB_STATUSES,
  MEMBERSHIP_STATUSES,
  PAYMENT_STATUSES,
  PORTAL_USER_STATUSES,
  SERVICE_REQUEST_STATUSES,
} from '@ias/shared';
import { uiStrings } from '../i18n/strings';
import { I18nProvider } from '../providers/I18nProvider';
import { getStatusTone, STATUS_STYLES, statusLabelKey, StatusPill, type StatusKind } from './StatusPill';

const FAMILIES: Record<StatusKind, readonly string[]> = {
  job: JOB_STATUSES,
  estimate: ESTIMATE_STATUSES,
  invoice: INVOICE_STATUSES,
  payment: PAYMENT_STATUSES,
  membership: MEMBERSHIP_STATUSES,
  serviceRequest: SERVICE_REQUEST_STATUSES,
  portalUser: PORTAL_USER_STATUSES,
  equipment: EQUIPMENT_STATUSES,
  finding: FINDING_RESULTS,
};

describe('StatusPill mapping', () => {
  it('covers every status of every @ias/shared enum, with labels in English and Spanish', () => {
    for (const [kind, statuses] of Object.entries(FAMILIES) as [StatusKind, readonly string[]][]) {
      const styles = STATUS_STYLES[kind] as Record<string, unknown>;
      expect(Object.keys(styles).sort()).toEqual([...statuses].sort());
      for (const status of statuses) {
        const key = statusLabelKey(kind, status as never);
        expect(uiStrings.en[key], `${key} (en)`).toBeTruthy();
        expect(uiStrings.es[key], `${key} (es)`).toBeTruthy();
      }
    }
  });

  it('uses consistent colors for the same meaning', () => {
    expect(getStatusTone('invoice', 'paid')).toBe('success');
    expect(getStatusTone('payment', 'succeeded')).toBe('success');
    expect(getStatusTone('estimate', 'approved')).toBe('success');
    expect(getStatusTone('job', 'completed')).toBe('success');
    expect(getStatusTone('payment', 'failed')).toBe('danger');
    expect(getStatusTone('membership', 'past_due')).toBe('danger');
    expect(getStatusTone('estimate', 'declined')).toBe('danger');
    expect(getStatusTone('job', 'in_progress')).toBe('accent');
    expect(getStatusTone('job', 'scheduled')).toBe('primary');
    expect(getStatusTone('invoice', 'void')).toBe('neutral');
    expect(getStatusTone('job', 'canceled')).toBe('neutral');
  });

  it('renders a bilingual label with the tone classes', () => {
    const { rerender } = render(<StatusPill kind="invoice" status="partially_paid" />);
    const pill = screen.getByText('Partially paid').closest('[data-status]')!;
    expect(pill.getAttribute('data-status')).toBe('partially_paid');
    expect(pill.className).toContain('text-warning');

    rerender(
      <I18nProvider language="es">
        <StatusPill kind="job" status="en_route" />
      </I18nProvider>,
    );
    expect(screen.getByText('En camino')).toBeTruthy();
  });

  it('animates the dot only for live states', () => {
    const { container, rerender } = render(<StatusPill kind="job" status="in_progress" />);
    expect(container.querySelector('.animate-pulse-dot')).not.toBeNull();
    rerender(<StatusPill kind="job" status="completed" />);
    expect(container.querySelector('.animate-pulse-dot')).toBeNull();
  });
});
