import { useId, useState, type CSSProperties, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { cn } from '../lib/cn';
import { renderIcon, type IconLike } from '../lib/icon';
import { readStorage, writeStorage } from '../lib/storage';
import { useT } from '../providers/I18nProvider';
import { Logo } from './Logo';
import { AuroraBackground } from './primitives';
import { Tooltip } from './Tooltip';

export interface NavItem {
  id: string;
  label: string;
  icon?: IconLike;
  href?: string;
  onClick?: () => void;
  /** Count or short text (e.g. pending approvals). */
  badge?: ReactNode;
  /** Show in the phone tab bar (max 5). */
  tab?: boolean;
}

export interface NavSection {
  id?: string;
  /** Small heading above the group ("Office", "Money"). */
  label?: string;
  items: NavItem[];
}

export interface NavLinkRenderProps {
  item: NavItem;
  className: string;
  children: ReactNode;
  'aria-current'?: 'page';
  'aria-label'?: string;
  onClick?: () => void;
}

export interface AppShellProps {
  nav: NavSection[];
  /** id of the active NavItem (e.g. from the router location). */
  activeId?: string;
  /** Phone tab bar items. Default: items with `tab: true`, else the first 5. */
  tabs?: NavItem[];
  /**
   * Render navigation links with your router:
   * renderLink={({ item, ...p }) => <Link to={item.href!} {...p} />}
   */
  renderLink?: (props: NavLinkRenderProps) => ReactNode;
  /** Sidebar/top bar brand. Default <Logo />. */
  brand?: ReactNode;
  brandCollapsed?: ReactNode;
  /** Phone top bar title (default: the brand). */
  title?: ReactNode;
  /** Left of the phone title (e.g. a back button). */
  topBarLeading?: ReactNode;
  /** Right side of the top bars (search, notifications, avatar…). */
  actions?: ReactNode;
  /** Left side of the desktop top bar (e.g. a global search). */
  desktopTopBar?: ReactNode;
  /** Bottom of the sidebar (user card, toggles). Receives the collapsed state. */
  sidebarFooter?: ReactNode | ((collapsed: boolean) => ReactNode);
  collapsible?: boolean;
  defaultCollapsed?: boolean;
  storageKey?: string | null;
  /** Website-style aurora glow behind the content. Default true. */
  aurora?: boolean;
  /** Content width. Default "default" (1360px). */
  width?: 'default' | 'narrow' | 'full';
  children: ReactNode;
}

const widthClass = { default: 'max-w-[var(--ias-content-max)]', narrow: 'max-w-3xl', full: 'max-w-none' };

function defaultRenderLink({ item, children, ...props }: NavLinkRenderProps) {
  if (item.href)
    return (
      <a href={item.href} {...props}>
        {children}
      </a>
    );
  return (
    <button type="button" {...props}>
      {children}
    </button>
  );
}

/**
 * App frame. Desktop (≥ 1024px): collapsible sidebar with sections + optional top bar.
 * Phones: glass top bar and bottom tab bar, padded for the notch and home indicator.
 */
export function AppShell({
  nav,
  activeId,
  tabs,
  renderLink = defaultRenderLink,
  brand,
  brandCollapsed,
  title,
  topBarLeading,
  actions,
  desktopTopBar,
  sidebarFooter,
  collapsible = true,
  defaultCollapsed = false,
  storageKey = 'ias.sidebar',
  aurora = true,
  width = 'default',
  children,
}: AppShellProps) {
  const t = useT();
  const layoutId = useId();
  const [collapsed, setCollapsedState] = useState(() => {
    const stored = storageKey ? readStorage(storageKey) : null;
    return stored ? stored === 'collapsed' : defaultCollapsed;
  });
  const setCollapsed = (value: boolean) => {
    setCollapsedState(value);
    if (storageKey) writeStorage(storageKey, value ? 'collapsed' : 'expanded');
  };

  const allItems = nav.flatMap((s) => s.items);
  const tabItems = (tabs ?? (allItems.some((i) => i.tab) ? allItems.filter((i) => i.tab) : allItems)).slice(0, 5);
  const footer = typeof sidebarFooter === 'function' ? sidebarFooter(collapsed) : sidebarFooter;
  const showDesktopBar = Boolean(desktopTopBar || actions);

  const style = {
    '--ias-sidebar-current': collapsed ? 'var(--ias-sidebar-w-collapsed)' : 'var(--ias-sidebar-w)',
  } as CSSProperties;

  return (
    <div className="relative min-h-dvh bg-bg text-fg" style={style}>
      <a
        href="#ias-main"
        className="fixed top-3 left-3 z-[100] -translate-y-24 rounded-pill bg-sunset px-4 py-2.5 text-sm font-bold text-on-sunset shadow-glow-sunset transition-transform focus:translate-y-[var(--ias-safe-top)]"
      >
        {t('ui.skipToContent')}
      </a>
      {aurora ? <AuroraBackground /> : null}

      {/* ───────── Desktop sidebar ───────── */}
      <aside
        className="fixed inset-y-0 left-0 z-40 hidden w-[var(--ias-sidebar-current)] flex-col border-r border-border bg-surface-1/75 backdrop-blur-xl transition-[width] duration-300 ease-out-expo lg:flex"
      >
        <div className={cn('flex h-[4.5rem] shrink-0 items-center gap-2', collapsed ? 'justify-center px-2' : 'justify-between pr-3 pl-5')}>
          {collapsed ? (brandCollapsed ?? <Logo variant="mark" size="sm" />) : (brand ?? <Logo size="sm" />)}
          {collapsible && !collapsed ? (
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              aria-label={t('nav.collapse')}
              className="grid size-10 place-items-center rounded-md text-subtle transition-colors hover:bg-fg/6 hover:text-fg"
            >
              <PanelLeftClose aria-hidden className="size-[18px]" />
            </button>
          ) : null}
        </div>
        <nav aria-label={t('nav.main')} className="scrollbar-none flex-1 overflow-y-auto px-3 pt-1 pb-4">
          {nav.map((section, sIndex) => (
            <div key={section.id ?? sIndex} className={cn(sIndex > 0 && 'mt-5')}>
              {section.label ? (
                collapsed ? (
                  <div aria-hidden className="mx-auto mb-2 h-px w-8 bg-border" />
                ) : (
                  <div className="eyebrow mb-1.5 px-3 text-subtle">{section.label}</div>
                )
              ) : null}
              <ul className="flex flex-col gap-0.5">
                {section.items.map((item) => {
                  const active = item.id === activeId;
                  const link = renderLink({
                    item,
                    onClick: item.onClick,
                    'aria-current': active ? 'page' : undefined,
                    'aria-label': collapsed ? item.label : undefined,
                    className: cn(
                      'group/nav relative flex h-11 w-full items-center gap-3 rounded-md text-[0.9375rem] font-medium outline-offset-0 transition-colors duration-150',
                      collapsed ? 'justify-center px-0' : 'px-3',
                      active ? 'text-fg' : 'text-muted hover:bg-fg/5 hover:text-fg',
                    ),
                    children: (
                      <>
                        {active ? (
                          <motion.span
                            layoutId={`side-${layoutId}`}
                            transition={{ type: 'spring', stiffness: 520, damping: 42 }}
                            className="absolute inset-0 rounded-md border border-primary/20 bg-primary/10 before:absolute before:top-2.5 before:bottom-2.5 before:-left-3 before:w-[3px] before:rounded-r-full before:bg-primary before:shadow-[0_0_12px_rgb(125_211_252/0.8)] before:content-['']"
                          />
                        ) : null}
                        <span className={cn('relative grid place-items-center [&_svg]:size-5', active ? 'text-primary' : 'text-subtle group-hover/nav:text-fg')}>
                          {renderIcon(item.icon, { strokeWidth: active ? 2.2 : 1.9 })}
                          {collapsed && item.badge != null ? (
                            <span aria-hidden className="absolute -top-1 -right-1.5 size-2.5 rounded-full bg-accent ring-2 ring-surface-1" />
                          ) : null}
                        </span>
                        {!collapsed ? <span className="relative flex-1 truncate text-left">{item.label}</span> : null}
                        {!collapsed && item.badge != null ? (
                          <span className="relative grid h-5.5 min-w-5.5 place-items-center rounded-pill bg-accent/15 px-1.5 text-[0.6875rem] font-bold text-accent tabular-nums">
                            {item.badge}
                          </span>
                        ) : null}
                      </>
                    ),
                  });
                  return (
                    <li key={item.id}>
                      {collapsed ? (
                        <Tooltip content={item.label} side="right">
                          <span className="block w-full">{link}</span>
                        </Tooltip>
                      ) : (
                        link
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
        {collapsible && collapsed ? (
          <div className="flex justify-center pb-2">
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              aria-label={t('nav.expand')}
              className="grid size-10 place-items-center rounded-md text-subtle transition-colors hover:bg-fg/6 hover:text-fg"
            >
              <PanelLeftOpen aria-hidden className="size-[18px]" />
            </button>
          </div>
        ) : null}
        {footer ? <div className={cn('shrink-0 border-t border-border', collapsed ? 'p-2' : 'p-3')}>{footer}</div> : null}
      </aside>

      {/* ───────── Phone top bar ───────── */}
      <header className="glass-strong sticky top-0 z-30 border-b border-border pt-safe px-safe lg:hidden">
        <div className="flex h-[var(--ias-topbar-h)] items-center gap-2 px-4">
          {topBarLeading}
          <div className="min-w-0 flex-1 truncate">
            {title ? <span className="font-display text-lg font-medium">{title}</span> : (brand ?? <Logo size="sm" />)}
          </div>
          {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
        </div>
      </header>

      {/* ───────── Content ───────── */}
      <div className="relative z-[1] transition-[padding] duration-300 ease-out-expo lg:pl-[var(--ias-sidebar-current)]">
        {showDesktopBar ? (
          <div className="glass-strong sticky top-0 z-30 hidden h-16 items-center gap-4 border-b border-border px-6 lg:flex xl:px-10">
            <div className="min-w-0 flex-1">{desktopTopBar}</div>
            {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
          </div>
        ) : null}
        <main
          id="ias-main"
          tabIndex={-1}
          className={cn(
            'mx-auto w-full px-4 pt-5 pb-[calc(var(--ias-tabbar-h)+var(--ias-safe-bottom)+1.5rem)] outline-none sm:px-6 lg:px-8 lg:pt-8 lg:pb-14 xl:px-10',
            widthClass[width],
          )}
        >
          {children}
        </main>
      </div>

      {/* ───────── Phone tab bar ───────── */}
      <nav
        data-ias-tabbar=""
        aria-label={t('nav.tabs')}
        className="glass-strong fixed inset-x-0 bottom-0 z-30 border-t border-border pb-safe px-safe lg:hidden"
      >
        <ul className="mx-auto flex h-[var(--ias-tabbar-h)] max-w-xl items-stretch justify-around px-1">
          {tabItems.map((item) => {
            const active = item.id === activeId;
            return (
              <li key={item.id} className="flex flex-1">
                {renderLink({
                  item,
                  onClick: item.onClick,
                  'aria-current': active ? 'page' : undefined,
                  className: cn(
                    'relative flex w-full flex-col items-center justify-center gap-1 text-[0.6875rem] font-semibold transition-colors',
                    active ? 'text-primary' : 'text-subtle hover:text-fg',
                  ),
                  children: (
                    <>
                      <span className="relative grid h-8 w-14 place-items-center">
                        {active ? (
                          <motion.span
                            layoutId={`tab-${layoutId}`}
                            transition={{ type: 'spring', stiffness: 520, damping: 40 }}
                            className="absolute inset-0 rounded-pill bg-primary/15"
                          />
                        ) : null}
                        <span className="relative [&_svg]:size-[22px]">{renderIcon(item.icon, { strokeWidth: active ? 2.3 : 1.9 })}</span>
                        {item.badge != null ? (
                          <span className="absolute -top-0.5 right-1.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-accent px-1 text-[0.625rem] leading-none font-bold text-accent-fg ring-2 ring-surface-1">
                            {item.badge}
                          </span>
                        ) : null}
                      </span>
                      <span className="max-w-full truncate px-1">{item.label}</span>
                    </>
                  ),
                })}
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
