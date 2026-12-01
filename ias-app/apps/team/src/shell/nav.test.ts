import { describe, expect, it, vi } from 'vitest';
import { activeNavId, buildFieldNav, buildOfficeNav, buildTabs, isOfficeRole } from './nav';

const t = (key: string) => key;
const ids = (nav: ReturnType<typeof buildOfficeNav>) => nav.flatMap((s) => s.items.map((i) => i.id));

describe('role-based navigation', () => {
  it('gives the owner every office area', () => {
    expect(ids(buildOfficeNav('owner', t))).toEqual([
      'today',
      'schedule',
      'jobs',
      'requests',
      'customers',
      'registrations',
      'memberships',
      'invoices',
      'pricebook',
      'reports',
      'team',
      'settings',
    ]);
  });

  it('hides owner-only areas from the dispatcher', () => {
    const nav = ids(buildOfficeNav('dispatcher', t));
    expect(nav).toContain('schedule');
    expect(nav).toContain('invoices');
    expect(nav).toContain('pricebook');
    expect(nav).not.toContain('reports');
    expect(nav).not.toContain('team');
    expect(nav).not.toContain('settings');
  });

  it('keeps technicians out of the office', () => {
    expect(isOfficeRole('technician')).toBe(false);
    expect(isOfficeRole('dispatcher')).toBe(true);
    expect(ids(buildOfficeNav('technician', t))).toEqual(['pricebook']);
    expect(buildFieldNav([], t)[0]!.items[0]!.href).toBe('/field');
  });

  it('shows counts as badges and inserts extra entries in the money section', () => {
    const nav = buildOfficeNav('owner', t, { newRequests: 3, pendingRegistrations: 120 }, [{ id: 'estimates', label: 'Estimates', href: '/estimates' }]);
    const items = nav.flatMap((s) => s.items);
    expect(items.find((i) => i.id === 'requests')?.badge).toBe(3);
    expect(items.find((i) => i.id === 'registrations')?.badge).toBe('99+');
    expect(nav.find((s) => s.id === 'money')?.items[0]?.id).toBe('estimates');
  });

  it('builds a phone tab bar with a More button', () => {
    const onMore = vi.fn();
    const tabs = buildTabs(buildOfficeNav('owner', t), t, onMore);
    expect(tabs.map((i) => i.id)).toEqual(['today', 'schedule', 'jobs', 'customers', '__more']);
    tabs[4]!.onClick!();
    expect(onMore).toHaveBeenCalled();
  });

  it('marks the active item by the longest matching path', () => {
    const nav = buildOfficeNav('owner', t, {}, [{ id: 'estimates', label: 'E', href: '/estimates' }]);
    expect(activeNavId('/jobs/123', nav)).toBe('jobs');
    expect(activeNavId('/customers/import', nav)).toBe('customers');
    expect(activeNavId('/settings/messages', nav)).toBe('settings');
    expect(activeNavId('/estimates/9', nav)).toBe('estimates');
    expect(activeNavId('/jobsx', nav)).toBeUndefined();
  });
});
