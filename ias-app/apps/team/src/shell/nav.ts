/**
 * Navigation per role. Pure functions so the role rules are unit-tested
 * (shell/nav.test.ts). The API enforces every permission anyway; this only
 * hides what a role can't use.
 */
import {
  BarChart3,
  CalendarDays,
  CircleDollarSign,
  ClipboardList,
  Inbox,
  LayoutDashboard,
  Menu,
  Settings,
  Snowflake,
  Tags,
  UserCheck,
  UserCog,
  Users,
  Wrench,
} from 'lucide-react';
import type { NavItem, NavSection } from '@ias/ui';
import { can, type Permission, type StaffRole } from '@ias/shared';

export interface NavCounts {
  newRequests?: number;
  pendingRegistrations?: number;
}

type Label = (key: string) => string;

interface OfficeEntry {
  id: string;
  labelKey: string;
  href: string;
  icon: NavItem['icon'];
  permission: Permission;
  tab?: boolean;
  badge?: keyof NavCounts;
}

const SECTIONS: { id: string; labelKey?: string; items: OfficeEntry[] }[] = [
  {
    id: 'work',
    items: [
      { id: 'today', labelKey: 'nav.today', href: '/today', icon: LayoutDashboard, permission: 'dashboard.office', tab: true },
      { id: 'schedule', labelKey: 'nav.schedule', href: '/schedule', icon: CalendarDays, permission: 'jobs.schedule', tab: true },
      { id: 'jobs', labelKey: 'nav.jobs', href: '/jobs', icon: Wrench, permission: 'jobs.read_all', tab: true },
      { id: 'requests', labelKey: 'nav.requests', href: '/requests', icon: Inbox, permission: 'requests.manage', badge: 'newRequests' },
    ],
  },
  {
    id: 'customers',
    labelKey: 'nav.section.customers',
    items: [
      { id: 'customers', labelKey: 'nav.customers', href: '/customers', icon: Users, permission: 'customers.read', tab: true },
      {
        id: 'registrations',
        labelKey: 'nav.registrations',
        href: '/registrations',
        icon: UserCheck,
        permission: 'registrations.approve',
        badge: 'pendingRegistrations',
      },
      { id: 'memberships', labelKey: 'nav.memberships', href: '/memberships', icon: Snowflake, permission: 'customers.read' },
    ],
  },
  {
    id: 'money',
    labelKey: 'nav.section.money',
    items: [
      { id: 'invoices', labelKey: 'nav.invoices', href: '/invoices', icon: CircleDollarSign, permission: 'invoices.write' },
      { id: 'pricebook', labelKey: 'nav.pricebook', href: '/pricebook', icon: Tags, permission: 'pricebook.read' },
    ],
  },
  {
    id: 'business',
    labelKey: 'nav.section.business',
    items: [
      { id: 'reports', labelKey: 'nav.reports', href: '/reports', icon: BarChart3, permission: 'reports.view' },
      { id: 'team', labelKey: 'nav.team', href: '/team', icon: UserCog, permission: 'team.manage' },
      { id: 'settings', labelKey: 'nav.settings', href: '/settings', icon: Settings, permission: 'settings.manage' },
    ],
  },
];

/** True when the role works from the office screens (owner, dispatcher). */
export function isOfficeRole(role: StaffRole): boolean {
  return can(role, 'dashboard.office');
}

/**
 * Office sidebar for a role. `extra` items (e.g. the estimates area) are
 * inserted at the top of the "money" section.
 */
export function buildOfficeNav(role: StaffRole, t: Label, counts: NavCounts = {}, extra: NavItem[] = []): NavSection[] {
  const sections: NavSection[] = [];
  for (const section of SECTIONS) {
    const items: NavItem[] = section.items
      .filter((item) => can(role, item.permission))
      .map((item) => {
        const count = item.badge ? counts[item.badge] : undefined;
        return {
          id: item.id,
          label: t(item.labelKey),
          href: item.href,
          icon: item.icon,
          ...(item.tab ? { tab: true } : {}),
          ...(count ? { badge: count > 99 ? '99+' : count } : {}),
        };
      });
    if (section.id === 'money') items.unshift(...extra.map((item) => ({ ...item, tab: false })));
    if (items.length) sections.push({ id: section.id, ...(section.labelKey ? { label: t(section.labelKey) } : {}), items });
  }
  return sections;
}

/** Technician navigation: the field area's own entries, else a single "My jobs" link. */
export function buildFieldNav(fieldNav: NavItem[], t: Label): NavSection[] {
  const items = fieldNav.length ? fieldNav : [{ id: 'field', label: t('nav.jobs'), href: '/field', icon: ClipboardList, tab: true }];
  return [{ id: 'field', items }];
}

/** Phone tab bar: up to four tab items plus "More" (opens the full menu). */
export function buildTabs(nav: NavSection[], t: Label, onMore: () => void): NavItem[] {
  const all = nav.flatMap((s) => s.items);
  const tabs = all.filter((i) => i.tab).slice(0, 4);
  if (all.length <= tabs.length) return tabs;
  return [...tabs, { id: '__more', label: t('nav.more'), icon: Menu, onClick: onMore }];
}

/** Which nav item a path belongs to: the item whose href is the longest prefix of the path. */
export function activeNavId(pathname: string, nav: NavSection[]): string | undefined {
  let best: { id: string; length: number } | undefined;
  for (const item of nav.flatMap((s) => s.items)) {
    if (!item.href) continue;
    const href = item.href.replace(/\/$/, '');
    if (pathname === href || pathname.startsWith(`${href}/`)) {
      if (!best || href.length > best.length) best = { id: item.id, length: href.length };
    }
  }
  return best?.id;
}

/** Permission needed for each office route prefix (used by the route guard). */
export const ROUTE_PERMISSIONS: Record<string, Permission> = Object.fromEntries(
  SECTIONS.flatMap((s) => s.items.map((i) => [i.href, i.permission])),
);
