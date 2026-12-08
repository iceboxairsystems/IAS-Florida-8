import { useMemo, useState } from 'react';
import { Link, Outlet, useLocation, useMatches, useNavigate } from 'react-router';
import { Keyboard, LogOut, Search, UserRound } from 'lucide-react';
import {
  AppShell,
  Avatar,
  Combobox,
  IconButton,
  LanguageToggle,
  Logo,
  Sheet,
  ThemeToggle,
  Tooltip,
  cn,
  type NavLinkRenderProps,
  type NavSection,
} from '@ias/ui';
import type { CustomerListItemDto, Page } from '@ias/shared';
import { fieldNav } from '../features/field';
import { estimateNav } from '../features/estimates';
import { useAuth, useWho } from '../auth/AuthProvider';
import { officeDashboard, useDashboard } from '../api/dashboard';
import { api } from '../lib/api';
import { PageTransition } from '../lib/motion';
import { useAppT } from '../i18n';
import { activeNavId, buildFieldNav, buildOfficeNav, buildTabs, isOfficeRole } from './nav';
import { CUSTOMER_SEARCH_ID, useShortcuts } from './useShortcuts';
import { Highlight } from '../components/Highlight';
import { OfflineBanner } from '../components/OfflineBanner';
import { ShortcutsDialog } from '../components/ShortcutsDialog';
import { PushSetup } from '../push/PushSetup';

function renderLink({ item, ...props }: NavLinkRenderProps) {
  if (item.href) return <Link to={item.href} {...props} />;
  return <button type="button" {...props} />;
}

/** Global search (desktop top bar): jump straight to a customer. "/" focuses it. */
function CustomerJump() {
  const t = useAppT();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  return (
    <Combobox<CustomerListItemDto>
      id={CUSTOMER_SEARCH_ID}
      label={t('nav.searchLabel')}
      hideLabel
      placeholder={t('nav.search')}
      value={null}
      onChange={(c) => c && navigate(`/customers/${c.id}`)}
      minChars={2}
      debounceMs={300}
      loadOptions={async (q) => {
        setQuery(q);
        return (await api.get<Page<CustomerListItemDto>>('/team/customers', { q, limit: 8 })).items;
      }}
      getOptionKey={(c) => c.id}
      getOptionLabel={(c) => c.displayName}
      getOptionDescription={(c) =>
        [c.primaryAddress ? `${c.primaryAddress.line1}, ${c.primaryAddress.city}` : null, c.phone].filter(Boolean).join(' · ')
      }
      renderOption={(c) => {
        const description = [c.primaryAddress ? `${c.primaryAddress.line1}, ${c.primaryAddress.city}` : null, c.phone].filter(Boolean).join(' · ');
        return (
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-semibold text-fg">
              <Highlight text={c.displayName} query={query} />
            </span>
            {description ? (
              <span className="truncate text-caption text-muted">
                <Highlight text={description} query={query} />
              </span>
            ) : null}
          </span>
        );
      }}
      leading={<Search aria-hidden />}
      className="max-w-md flex-1"
    />
  );
}

export function Shell() {
  const t = useAppT();
  const who = useWho();
  const { signOut } = useAuth();
  const location = useLocation();
  const matches = useMatches();
  const [moreOpen, setMoreOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const office = isOfficeRole(who.role);
  const dashboard = useDashboard(office);
  const data = officeDashboard(dashboard.data);
  const counts = {
    newRequests: data?.serviceRequests.newCount ?? 0,
    pendingRegistrations: data?.pendingRegistrations.count ?? 0,
  };
  useShortcuts({ enabled: office, onHelp: () => setShortcutsOpen(true) });

  const nav: NavSection[] = useMemo(
    () => (office ? buildOfficeNav(who.role, t as (k: string) => string, counts, estimateNav) : buildFieldNav(fieldNav, t as (k: string) => string)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [office, who.role, t, counts.newRequests, counts.pendingRegistrations],
  );
  const tabs = useMemo(() => buildTabs(nav, t as (k: string) => string, () => setMoreOpen(true)), [nav, t]);
  const activeId = location.pathname.startsWith('/me') ? 'me' : activeNavId(location.pathname, nav);
  const roleLabel = t(`role.${who.role}`);
  // One transition per screen: the deepest matched route, so picking an item inside a screen
  // (e.g. a request in the list) doesn't replay it.
  const screenKey = matches[matches.length - 1]?.id ?? location.pathname;

  const userCard = (collapsed: boolean) =>
    collapsed ? (
      <div className="flex flex-col items-center gap-1 py-1">
        <Tooltip content={t('nav.profile')} side="right">
          <Link to="/me" aria-label={t('nav.profile')} className="rounded-full">
            <Avatar name={who.name} size="sm" decorative />
          </Link>
        </Tooltip>
      </div>
    ) : (
      <div className="flex items-center gap-2">
        <Link
          to="/me"
          className={cn(
            'flex min-w-0 flex-1 items-center gap-3 rounded-lg p-2 transition-colors hover:bg-fg/5',
            activeId === 'me' && 'bg-primary/10',
          )}
        >
          <Avatar name={who.name} size="md" decorative />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold">{who.name}</span>
            <span className="block truncate text-caption text-subtle">{roleLabel}</span>
          </span>
        </Link>
        <IconButton label={t('nav.signOut')} icon={LogOut} variant="ghost" size="sm" tooltip onClick={() => void signOut()} />
      </div>
    );

  return (
    <AppShell
      nav={nav}
      tabs={tabs}
      activeId={moreOpen ? '__more' : activeId}
      renderLink={renderLink}
      brand={<Logo size="sm" product="Team" />}
      desktopTopBar={
        office ? (
          <div className="flex items-center gap-2">
            <CustomerJump />
            <IconButton
              label={t('shortcuts.button')}
              icon={Keyboard}
              variant="ghost"
              size="sm"
              tooltip
              onClick={() => setShortcutsOpen(true)}
              className="text-subtle"
            />
          </div>
        ) : undefined
      }
      actions={
        <>
          <span className="hidden lg:contents">
            <LanguageToggle size="sm" />
          </span>
          <ThemeToggle />
          <span className="lg:hidden">
            <Link to="/me" aria-label={t('nav.profile')} className="grid size-11 place-items-center rounded-full">
              <Avatar name={who.name} size="sm" decorative />
            </Link>
          </span>
        </>
      }
      sidebarFooter={userCard}
    >
      <OfflineBanner />
      <PushSetup />
      <PageTransition key={screenKey}>
        <Outlet />
      </PageTransition>
      {office ? <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} /> : null}
      <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} title={t('nav.menu')} side="bottom">
        <nav aria-label={t('nav.menu')} className="grid gap-5 pb-2">
          {nav.map((section) => (
            <div key={section.id}>
              {section.label ? <div className="eyebrow mb-2 px-1 text-subtle">{section.label}</div> : null}
              <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {section.items.map((item) => {
                  const Icon = item.icon as React.ComponentType<{ className?: string }> | undefined;
                  const active = item.id === activeId;
                  return (
                    <li key={item.id}>
                      <Link
                        to={item.href ?? '/'}
                        onClick={() => setMoreOpen(false)}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'press-tilt relative flex min-h-[84px] flex-col items-center justify-center gap-2 rounded-lg border px-2 py-3 text-center text-[0.8125rem] font-semibold transition-colors',
                          active ? 'border-primary/30 bg-primary/12 text-primary' : 'border-border bg-surface-2/50 text-fg hover:bg-fg/5',
                        )}
                      >
                        {Icon ? <Icon className="size-6" /> : null}
                        <span className="leading-tight">{item.label}</span>
                        {item.badge != null ? (
                          <span className="absolute top-1.5 right-1.5 grid h-5 min-w-5 place-items-center rounded-pill bg-accent px-1.5 text-[0.6875rem] font-bold text-accent-fg">
                            {item.badge}
                          </span>
                        ) : null}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          <div className="grid gap-2 border-t border-border pt-4">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm text-muted">{t('common.language')}</span>
              <LanguageToggle />
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Link
                to="/me"
                onClick={() => setMoreOpen(false)}
                className="flex h-12 items-center justify-center gap-2 rounded-pill border border-border-strong font-semibold"
              >
                <UserRound aria-hidden className="size-5" />
                {t('nav.profile')}
              </Link>
              <button
                type="button"
                onClick={() => void signOut()}
                className="flex h-12 items-center justify-center gap-2 rounded-pill border border-border-strong font-semibold text-danger"
              >
                <LogOut aria-hidden className="size-5" />
                {t('nav.signOut')}
              </button>
            </div>
          </div>
        </nav>
      </Sheet>
    </AppShell>
  );
}
