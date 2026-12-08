import { useEffect, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Building2, CalendarDays, CircleUser, CreditCard, History, House, Phone, Receipt, Snowflake } from 'lucide-react';
import { AppShell, Avatar, LanguageToggle, ThemeToggle, cn, useFormatters, useIsDesktop, type NavSection } from '@ias/ui';
import { useHome, usePortalMe } from '../api/portal';
import { useSession } from '../lib/auth';
import { COMPANY, telHref } from '../lib/config';
import { useAppT } from '../i18n';
import { PushSetup } from '../push/PushSetup';
import { PageTransition } from './motion/PageTransition';
import { PullToRefresh } from './PullToRefresh';

/** Which navigation item a path belongs to. Phones only have the four tabs. */
export function navIdFor(pathname: string, desktop: boolean): string {
  const first = pathname.split('/')[1] ?? '';
  const tabOf: Record<string, string> = {
    '': 'home',
    visits: 'visits',
    request: 'visits',
    requests: 'visits',
    billing: 'billing',
    estimates: 'billing',
    invoices: 'billing',
    payments: desktop ? 'payments' : 'billing',
    'payment-methods': desktop ? 'payment-methods' : 'billing',
    'my-home': desktop ? 'my-home' : 'home',
    equipment: desktop ? 'my-home' : 'home',
    membership: desktop ? 'membership' : 'home',
    memberships: desktop ? 'membership' : 'home',
    account: 'account',
  };
  return tabOf[first] ?? 'home';
}

function CallIconLink({ label }: { label: string }) {
  return (
    <a
      href={telHref()}
      aria-label={label}
      className="grid size-11 place-items-center rounded-pill border border-accent/35 bg-accent/12 text-accent transition-colors hover:bg-accent/20"
    >
      <Phone aria-hidden className="size-5" />
    </a>
  );
}

/** Signed-in frame: sidebar on desktop, top bar + bottom tabs on phones. */
export function ClientShell({ children }: { children: ReactNode }) {
  const t = useAppT();
  const f = useFormatters();
  const desktop = useIsDesktop();
  const location = useLocation();
  const session = useSession();
  const home = useHome();
  const me = usePortalMe();

  // New screen: start at the top (keep position when only the query string changes).
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [location.pathname]);

  const commercial = me.data?.customer.type === 'commercial';
  const billingBadge = home.data ? home.data.openEstimatesCount + home.data.unpaidInvoices.count : 0;

  const nav: NavSection[] = [
    {
      id: 'main',
      items: [
        { id: 'home', label: t('nav.home'), icon: House, href: '/', tab: true },
        { id: 'visits', label: t('nav.visits'), icon: CalendarDays, href: '/visits', tab: true },
        { id: 'billing', label: t('nav.billing'), icon: Receipt, href: '/billing', tab: true, badge: billingBadge > 0 ? billingBadge : undefined },
        { id: 'account', label: t('nav.account'), icon: CircleUser, href: '/account', tab: true },
      ],
    },
    {
      id: 'home',
      label: t('nav.section.yourHome'),
      items: [
        { id: 'my-home', label: commercial ? t('nav.myBuildings') : t('nav.myHome'), icon: Building2, href: '/my-home' },
        { id: 'membership', label: t('nav.membership'), icon: Snowflake, href: '/membership' },
      ],
    },
    {
      id: 'money',
      label: t('nav.section.money'),
      items: [
        { id: 'payment-methods', label: t('nav.paymentMethods'), icon: CreditCard, href: '/payment-methods' },
        { id: 'payments', label: t('nav.payments'), icon: History, href: '/payments' },
      ],
    },
  ];

  const name = me.data?.user.name ?? session.who?.name ?? '';
  const place = me.data?.customer.displayName;
  const callLabel = t('nav.callUsAria', { phone: f.phone(COMPANY.phone) });

  return (
    <AppShell
      nav={nav}
      activeId={navIdFor(location.pathname, desktop)}
      storageKey="ias.client.sidebar"
      renderLink={({ item, className, children: content, ...rest }) => (
        <Link to={item.href ?? '/'} className={className} {...rest}>
          {content}
        </Link>
      )}
      actions={
        <span className="ias-hit-area contents">
          <LanguageToggle />
          <span className="hidden lg:contents">
            <ThemeToggle />
            <a
              href={telHref()}
              className="inline-flex h-11 items-center gap-2 rounded-pill border border-accent/35 bg-accent/12 px-4 text-sm font-bold text-accent tabular-nums transition-colors hover:bg-accent/20"
            >
              <Phone aria-hidden className="size-4" />
              {f.phone(COMPANY.phone)}
            </a>
          </span>
          <span className="contents lg:hidden">
            <CallIconLink label={callLabel} />
          </span>
        </span>
      }
      sidebarFooter={(collapsed) => (
        <Link
          to="/account"
          className={cn('flex items-center gap-3 rounded-lg p-2 transition-colors hover:bg-fg/5', collapsed && 'justify-center')}
          aria-label={collapsed ? name : undefined}
        >
          <Avatar name={name || '?'} size={collapsed ? 'sm' : 'md'} />
          {!collapsed ? (
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-fg">{name}</span>
              {place && place !== name ? <span className="block truncate text-caption text-subtle">{place}</span> : null}
            </span>
          ) : null}
        </Link>
      )}
    >
      {children}
    </AppShell>
  );
}

/** Layout route: the shell around the active page, with the shared page transition and pull-to-refresh. */
export function ClientLayoutRoute() {
  const queryClient = useQueryClient();
  return (
    <ClientShell>
      <PushSetup />
      <PullToRefresh onRefresh={() => queryClient.invalidateQueries({ queryKey: ['portal'] })} />
      <PageTransition />
    </ClientShell>
  );
}
