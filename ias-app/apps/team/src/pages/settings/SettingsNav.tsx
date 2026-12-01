import { NavLink } from 'react-router';
import { DatabaseBackup, MessageSquareText, SlidersHorizontal } from 'lucide-react';
import { cn } from '@ias/ui';
import { useWho } from '../../auth/AuthProvider';
import { hasPermission } from '../../auth/logic';
import { useAppT } from '../../i18n';

/** Pill navigation between the settings pages. */
export function SettingsNav() {
  const t = useAppT();
  const who = useWho();
  const links = [
    { to: '/settings', label: t('settings.tab.rules'), icon: SlidersHorizontal, show: hasPermission(who, 'settings.manage') },
    { to: '/settings/messages', label: t('settings.tab.messages'), icon: MessageSquareText, show: hasPermission(who, 'templates.manage') },
    { to: '/settings/backups', label: t('settings.tab.backups'), icon: DatabaseBackup, show: hasPermission(who, 'backups.manage') },
  ].filter((l) => l.show);
  return (
    <nav aria-label={t('nav.settings')} className="scrollbar-none -mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <ul className="inline-flex gap-1 rounded-pill border border-border bg-surface-2/60 p-1">
        {links.map(({ to, label, icon: Icon }) => (
          <li key={to}>
            <NavLink
              to={to}
              end
              className={({ isActive }) =>
                cn(
                  'inline-flex h-10 items-center gap-2 rounded-pill px-4 text-sm font-semibold whitespace-nowrap transition-colors',
                  isActive ? 'bg-primary text-primary-fg shadow-glow-ice' : 'text-muted hover:text-fg',
                )
              }
            >
              <Icon aria-hidden className="size-4" />
              {label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
