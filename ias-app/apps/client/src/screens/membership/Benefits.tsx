import { BadgePercent, CalendarCheck2, Moon, Stethoscope, Zap } from 'lucide-react';
import { useBusiness } from '../../api/business';
import { cn, useFormatters } from '@ias/ui';
import { percentFromBps } from '../../lib/billing';
import { useAppT } from '../../i18n';
import { IconTile } from '../../components/IconTile';

/** The Deep Freeze benefits, as on iasflorida.com/plans. */
export function DeepFreezeBenefits({ className, compact = false }: { className?: string; compact?: boolean }) {
  const business = useBusiness();
  const t = useAppT();
  const f = useFormatters();
  const fee = f.money(business.diagnosticFeeCents).replace(/\.00$/, '');
  const items = [
    { icon: <CalendarCheck2 aria-hidden />, tone: 'ice' as const, title: t('mem.benefit.tuneups'), body: t('mem.benefit.tuneupsBody') },
    { icon: <BadgePercent aria-hidden />, tone: 'mint' as const, title: t('mem.benefit.discount', { pct: percentFromBps(business.memberRepairDiscountBps) }), body: t('mem.benefit.discountBody') },
    { icon: <Stethoscope aria-hidden />, tone: 'violet' as const, title: t('mem.benefit.diagnostic', { fee }), body: t('mem.benefit.diagnosticBody') },
    { icon: <Zap aria-hidden />, tone: 'sunset' as const, title: t('mem.benefit.priority'), body: t('mem.benefit.priorityBody') },
    { icon: <Moon aria-hidden />, tone: 'indigo' as const, title: t('mem.benefit.afterHours'), body: t('mem.benefit.afterHoursBody', { days: business.memberAfterHoursWaiverAfterDays }) },
  ];
  return (
    <ul className={cn('grid gap-4', !compact && 'sm:grid-cols-2', className)}>
      {items.map((item) => (
        <li key={item.title} className="flex gap-3.5">
          <IconTile tone={item.tone} size="sm">
            {item.icon}
          </IconTile>
          <div className="min-w-0">
            <p className="text-[0.9375rem] font-bold text-fg">{item.title}</p>
            {!compact ? <p className="mt-0.5 text-sm leading-relaxed text-muted">{item.body}</p> : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
