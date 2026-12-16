import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Phone } from 'lucide-react';
import { AuroraBackground, LanguageToggle, Logo, ThemeToggle, clockToMinutes, cn, useFormatters } from '@ias/ui';
import { useBusiness } from '../api/business';
import { COMPANY, telHref } from '../lib/config';
import { useAppT } from '../i18n';

/**
 * Frame for screens before sign-in: brand bar with language and theme,
 * a centered card, and the emergency line always one tap away.
 */
export function AuthLayout({ children, wide = false, className }: { children: ReactNode; wide?: boolean; className?: string }) {
  const t = useAppT();
  const f = useFormatters();
  const business = useBusiness();
  const until = f.clock(clockToMinutes(business.emergencyDispatchUntil) ?? 22 * 60);
  return (
    // overflow-x-clip: the Welcome card's tilt and glow may poke past the edge on phones; nothing here scrolls sideways.
    <div className="relative flex min-h-dvh flex-col overflow-x-clip bg-bg text-fg">
      <AuroraBackground />
      <header className="relative z-[2] pt-safe px-safe">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-3 px-4 sm:h-20 sm:px-6">
          <Link to="/welcome" className="-ml-1 inline-flex min-h-11 items-center rounded-md px-1" aria-label="IAS Florida">
            <Logo size="sm" />
          </Link>
          <div className="ias-hit-area flex items-center gap-2">
            <LanguageToggle />
            <ThemeToggle />
          </div>
        </div>
      </header>
      <main id="ias-main" className={cn('relative z-[1] flex flex-1 flex-col px-4 pb-8 sm:px-6', className)}>
        <div className={cn('mx-auto flex w-full flex-1 flex-col', wide ? 'max-w-6xl' : 'max-w-md')}>{children}</div>
      </main>
      <footer className="relative z-[1] pb-safe px-safe">
        <div className="mx-auto flex w-full max-w-6xl flex-col items-center justify-center gap-1 px-4 pb-5 text-center text-caption text-subtle sm:flex-row sm:gap-3">
          <span>{t('welcome.emergency', { until })}</span>
          <a href={telHref()} className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-primary tabular-nums hover:underline">
            <Phone aria-hidden className="size-4" />
            {f.phone(COMPANY.phone)}
          </a>
        </div>
      </footer>
    </div>
  );
}

/** The frosted card used by sign-in and sign-up. */
export function AuthCard({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('glass gradient-border relative rounded-2xl p-5 shadow-pop sm:p-8', className)}>{children}</div>
  );
}
