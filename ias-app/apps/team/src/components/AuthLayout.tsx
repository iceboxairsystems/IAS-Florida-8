import type { ReactNode } from 'react';
import { CalendarClock, FileSignature, Snowflake } from 'lucide-react';
import { AuroraBackground, Card, LanguageToggle, Logo, Spinner, ThemeToggle } from '@ias/ui';
import { useAppT } from '../i18n';

/** Split-screen frame for sign-in, two-step verification, invites and password resets. */
export function AuthLayout({
  title,
  subtitle,
  icon,
  children,
  wide = false,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  children: ReactNode;
  wide?: boolean;
}) {
  const t = useAppT();
  const points = [
    { icon: CalendarClock, text: t('auth.heroPoint1') },
    { icon: FileSignature, text: t('auth.heroPoint2') },
    { icon: Snowflake, text: t('auth.heroPoint3') },
  ];
  return (
    <div className="relative min-h-dvh bg-bg text-fg">
      <AuroraBackground />
      <div className="relative z-[1] grid min-h-dvh lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
        {/* Brand panel (desktop): the logo is announced; the marketing copy is decorative (the form has the page's heading). */}
        <section className="relative hidden overflow-hidden border-r border-border lg:flex lg:flex-col lg:justify-between lg:p-12 xl:p-16">
          <div aria-hidden className="grid-pattern pointer-events-none absolute inset-0 opacity-40" />
          <div aria-hidden className="pointer-events-none absolute -top-40 -left-32 size-[520px] rounded-full bg-primary/14 blur-3xl" />
          <div aria-hidden className="pointer-events-none absolute -right-24 bottom-[-180px] size-[460px] rounded-full bg-accent/16 blur-3xl" />
          <div className="relative">
            <Logo size="md" product="Team" />
          </div>
          <div aria-hidden className="relative max-w-xl">
            <div className="eyebrow mb-4 text-accent">{t('auth.tagline')}</div>
            <h1 className="font-display text-display leading-[1.05] font-normal text-balance">
              <span className="text-gradient-ice">{t('auth.heroTitle')}</span>
            </h1>
            <p className="mt-5 max-w-md text-lg text-muted">{t('auth.heroBody')}</p>
            <ul className="mt-10 grid gap-3">
              {points.map(({ icon: Icon, text }) => (
                <li key={text} className="glass flex items-center gap-3 rounded-lg px-4 py-3">
                  <span className="grid size-9 place-items-center rounded-[10px] bg-primary/14 text-primary">
                    <Icon className="size-[18px]" />
                  </span>
                  <span className="font-semibold">{text}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="relative text-caption text-subtle">© IAS Florida LLC · Miami, FL</div>
        </section>

        {/* Form */}
        <section className="flex min-h-dvh flex-col px-4 pt-safe pb-safe sm:px-8">
          <div className="flex items-center justify-between gap-3 py-4">
            <span className="lg:invisible">
              <Logo size="sm" product="Team" />
            </span>
            <div className="flex items-center gap-2">
              <LanguageToggle size="sm" />
              <ThemeToggle />
            </div>
          </div>
          <div className="flex flex-1 items-center justify-center py-6 sm:py-10">
            <Card variant="glass" padding="lg" className={wide ? 'w-full max-w-xl' : 'w-full max-w-md'}>
              {icon ? <div className="mb-5">{icon}</div> : null}
              <h1 className="font-display text-title leading-tight font-normal">{title}</h1>
              {subtitle ? <p className="mt-2 text-muted">{subtitle}</p> : null}
              <div className="mt-7">{children}</div>
            </Card>
          </div>
        </section>
      </div>
    </div>
  );
}

/** Icon tile used at the top of auth cards. */
export function AuthIcon({ children, tone = 'primary' }: { children: ReactNode; tone?: 'primary' | 'accent' | 'success' | 'danger' }) {
  const toneClass = {
    primary: 'bg-primary/14 text-primary',
    accent: 'bg-accent/14 text-accent',
    success: 'bg-success/14 text-success',
    danger: 'bg-danger/14 text-danger',
  }[tone];
  return <span className={`grid size-12 place-items-center rounded-[14px] [&_svg]:size-6 ${toneClass}`}>{children}</span>;
}

/** Full-screen loader while the session is checked. */
export function Splash({ label }: { label: string }) {
  return (
    <div className="relative grid min-h-dvh place-items-center bg-bg text-fg">
      <AuroraBackground />
      <div className="relative z-[1] flex flex-col items-center gap-5" role="status" aria-live="polite">
        <Logo variant="mark" size="lg" />
        <span className="flex items-center gap-2.5 text-muted">
          <Spinner />
          {label}
        </span>
      </div>
    </div>
  );
}
