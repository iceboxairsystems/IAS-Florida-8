import { Phone, ShieldAlert, Siren } from 'lucide-react';
import { useBusiness } from '../api/business';
import { clockToMinutes, cn, useFormatters, useI18n, useNow } from '@ias/ui';
import { hoursText } from '../lib/billing';
import { COMPANY, telHref } from '../lib/config';
import { emergencyDispatchOpen } from '../lib/visits';
import { useAppT } from '../i18n';

/** Big "call us" button for emergencies. */
/** "10 PM" from the business setting "22:00". */
function clockOf(f: ReturnType<typeof useFormatters>, hhmm: string, fallbackMinutes: number): string {
  return f.clock(clockToMinutes(hhmm) ?? fallbackMinutes);
}

export function EmergencyCallButton({ className, label }: { className?: string; label?: string }) {
  const business = useBusiness();
  const t = useAppT();
  const f = useFormatters();
  const until = clockOf(f, business.emergencyDispatchUntil, 22 * 60);
  return (
    <a
      href={telHref()}
      className={cn(
        'group relative flex min-h-14 items-center gap-3 overflow-hidden rounded-xl border border-danger/35 bg-danger/10 px-4 py-3 text-left transition-colors hover:bg-danger/16',
        className,
      )}
    >
      <span className="relative grid size-10 shrink-0 place-items-center rounded-full bg-danger-solid text-white shadow-[0_8px_20px_-8px_rgb(225_29_72/0.8)]">
        <Phone aria-hidden className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[0.9375rem] font-bold text-fg">{label ?? t('home.emergency')}</span>
        <span className="block text-caption text-muted tabular-nums">
          {f.phone(COMPANY.phone)} · {t('home.emergencyHint', { until })}
        </span>
      </span>
    </a>
  );
}

/** What to do in an emergency: call, the after-hours fee in plain words, and safety first. */
export function EmergencyPanel({ className }: { className?: string }) {
  const business = useBusiness();
  const t = useAppT();
  const f = useFormatters();
  const { language } = useI18n();
  const now = useNow();
  const open = emergencyDispatchOpen(business.emergencyDispatchFrom, business.emergencyDispatchUntil, now);
  const fee = f.money(business.afterHoursFeeCents).replace(/\.00$/, '');
  const until = clockOf(f, business.emergencyDispatchUntil, 22 * 60);
  const from = clockOf(f, business.emergencyDispatchFrom, 7 * 60);

  return (
    <section
      aria-labelledby="emergency-title"
      className={cn('relative overflow-hidden rounded-xl border border-danger/35 bg-danger/[0.07] p-4 sm:p-5', className)}
    >
      <span aria-hidden className="pointer-events-none absolute -top-16 -right-16 size-48 rounded-full bg-danger/15 blur-3xl" />
      <div className="relative flex flex-col gap-4">
        <div className="flex items-start gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-[13px] bg-danger-solid text-white">
            <Siren aria-hidden className="size-5" />
          </span>
          <div className="min-w-0">
            <h2 id="emergency-title" className="font-display text-heading font-normal text-fg">
              {t('request.emergency.title')}
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-muted">{open ? t('request.emergency.body', { until }) : t('request.emergency.closed', { from })}</p>
          </div>
        </div>

        <a
          href={telHref()}
          className="flex h-14 items-center justify-center gap-2.5 rounded-pill bg-danger-solid px-6 text-[1.0625rem] font-bold text-white shadow-[0_12px_30px_-12px_rgb(225_29_72/0.9)] transition-[filter] hover:brightness-110 tabular-nums"
        >
          <Phone aria-hidden className="size-5" />
          {t('common.callPhone', { phone: f.phone(COMPANY.phone) })}
        </a>

        <ul className="flex flex-col gap-2 text-sm leading-relaxed text-muted">
          <li>{t('request.emergency.fee', { hours: hoursText(business.regularHours, language), fee })}</li>
          <li>{t('request.emergency.member', { days: business.memberAfterHoursWaiverAfterDays })}</li>
        </ul>
        <p className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2.5 text-sm font-medium text-fg">
          <ShieldAlert aria-hidden className="mt-0.5 size-4.5 shrink-0 text-warning" />
          {t('request.emergency.safety')}
        </p>
      </div>
    </section>
  );
}
