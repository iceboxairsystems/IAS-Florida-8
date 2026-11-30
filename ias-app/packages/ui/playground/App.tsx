import { useEffect, useState } from 'react';
import { Bell, CalendarDays, FileText, Layers, LayoutDashboard, Users, Wrench } from 'lucide-react';
import { AppShell, Avatar, IconButton, LanguageToggle, SearchInput, ThemeToggle, type NavSection } from '../src';
import { useAppT } from './i18n';
import { DashboardPage } from './pages/Dashboard';
import { SchedulePage } from './pages/Schedule';
import { JobPage } from './pages/Job';
import { EstimatePage } from './pages/Estimate';
import { CustomerPage } from './pages/Customer';
import { CatalogPage } from './pages/Catalog';

const PAGES = ['today', 'schedule', 'job', 'estimate', 'customer', 'components'] as const;
type Page = (typeof PAGES)[number];

function readHash(): Page {
  const h = window.location.hash.replace('#', '') as Page;
  return PAGES.includes(h) ? h : 'today';
}

export function App() {
  const t = useAppT();
  const [page, setPage] = useState<Page>(readHash);
  useEffect(() => {
    const onHash = () => {
      setPage(readHash());
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const nav: NavSection[] = [
    {
      id: 'office',
      items: [
        { id: 'today', label: t('nav.today'), icon: LayoutDashboard, href: '#today', tab: true },
        { id: 'schedule', label: t('nav.schedule'), icon: CalendarDays, href: '#schedule', tab: true },
        { id: 'job', label: t('nav.job'), icon: Wrench, href: '#job', tab: true, badge: 3 },
      ],
    },
    {
      id: 'sales',
      label: t('nav.sales'),
      items: [
        { id: 'estimate', label: t('nav.estimates'), icon: FileText, href: '#estimate', tab: true },
        { id: 'customer', label: t('nav.customers'), icon: Users, href: '#customer', tab: true },
      ],
    },
    {
      id: 'system',
      label: t('nav.system'),
      items: [{ id: 'components', label: t('nav.components'), icon: Layers, href: '#components' }],
    },
  ];

  return (
    <AppShell
      nav={nav}
      activeId={page}
      desktopTopBar={<SearchInput className="max-w-md" size="sm" placeholder={t('search.global')} />}
      actions={
        <>
          <span className="hidden lg:contents">
            <LanguageToggle />
          </span>
          <ThemeToggle />
          <IconButton label="Notifications" icon={Bell} badge={2} variant="ghost" tooltip />
          <span className="hidden lg:contents">
            <Avatar name="Ana Morales" color="sunset" size="sm" />
          </span>
        </>
      }
      sidebarFooter={(collapsed) =>
        collapsed ? (
          <div className="flex justify-center py-1">
            <Avatar name="Ana Morales" color="sunset" size="sm" status="online" />
          </div>
        ) : (
          <div className="flex items-center gap-3 rounded-lg p-2">
            <Avatar name="Ana Morales" color="sunset" size="md" status="online" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold">Ana Morales</div>
              <div className="truncate text-caption text-subtle">Owner · IAS Florida</div>
            </div>
          </div>
        )
      }
    >
      {page === 'today' && <DashboardPage />}
      {page === 'schedule' && <SchedulePage />}
      {page === 'job' && <JobPage />}
      {page === 'estimate' && <EstimatePage />}
      {page === 'customer' && <CustomerPage />}
      {page === 'components' && <CatalogPage />}
    </AppShell>
  );
}
