import { useId, type PointerEvent, type ReactNode } from 'react';
import { motion, useMotionValue, useReducedMotion, useSpring, useTransform } from 'motion/react';
import { Check } from 'lucide-react';
import type { MembershipPlan, MembershipStatus } from '@ias/shared';
import { cn } from '../lib/cn';
import type { DateLike } from '../lib/datetime';
import { useT } from '../providers/I18nProvider';
import { useFormatters } from '../providers/useFormatters';
import { LogoMark } from './Logo';
import { statusLabelKey } from './StatusPill';

export interface MembershipCardProps {
  plan: MembershipPlan;
  status?: MembershipStatus;
  memberName: string;
  /** Building or property name for Glacier. */
  propertyName?: string;
  memberSince?: DateLike;
  nextVisit?: DateLike;
  /** Price in cents per interval. */
  priceCents?: number;
  interval?: 'month' | 'quarter' | 'year';
  /** "DF-000123" */
  memberNumber?: string;
  /** Visits used this year (Deep Freeze: 2 included). */
  visits?: { used: number; total: number };
  /** Show the plan perks under the card. */
  showPerks?: boolean;
  /** Extra content under the card (buttons…). */
  footer?: ReactNode;
  className?: string;
}

const statusDot: Record<MembershipStatus, string> = {
  pending: 'bg-white/70',
  active: 'bg-[#34d399]',
  past_due: 'bg-[#fb7185]',
  paused: 'bg-[#fbbf24]',
  canceled: 'bg-white/50',
};

const surfaces: Record<MembershipPlan, string> = {
  deep_freeze:
    'bg-[radial-gradient(120%_90%_at_100%_0%,rgb(125_211_252/0.55),transparent_55%),radial-gradient(80%_70%_at_0%_100%,rgb(14_165_233/0.35),transparent_60%),linear-gradient(150deg,#0c4a6e_0%,#0a3556_38%,#082238_70%,#050b14_100%)]',
  glacier:
    'bg-[radial-gradient(110%_90%_at_100%_0%,rgb(251_191_36/0.28),transparent_55%),radial-gradient(90%_80%_at_0%_100%,rgb(45_212_191/0.22),transparent_60%),linear-gradient(150deg,#123a4a_0%,#0b2532_40%,#081520_72%,#050b14_100%)]',
};

/** Faceted ice crystal texture. */
function Facets({ gold }: { gold: boolean }) {
  const stroke = gold ? 'rgb(253 230 138 / 0.16)' : 'rgb(186 230 253 / 0.16)';
  return (
    <svg aria-hidden viewBox="0 0 400 252" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 size-full">
      <g fill="none" stroke={stroke} strokeWidth="1">
        <path d="M230 0 L300 90 L400 60" />
        <path d="M300 90 L260 170 L400 210" />
        <path d="M260 170 L330 252" />
        <path d="M300 90 L400 140" />
        <path d="M230 0 L180 70 L300 90" />
      </g>
      <g fill={gold ? 'rgb(253 230 138 / 0.05)' : 'rgb(186 230 253 / 0.06)'}>
        <path d="M230 0 L300 90 L400 60 L400 0 Z" />
        <path d="M300 90 L260 170 L400 210 L400 140 Z" />
      </g>
    </svg>
  );
}

function Snowflake({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 48 48" className={className} fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round">
      {[0, 60, 120, 180, 240, 300].map((deg) => (
        <g key={deg} transform={`rotate(${deg} 24 24)`}>
          <path d="M24 24V4" />
          <path d="M19 8 24 12.5 29 8" />
          <path d="M20.5 15 24 18 27.5 15" />
        </g>
      ))}
    </svg>
  );
}

/** Deep Freeze / Glacier membership card with frosted ice styling and a subtle 3D tilt. */
export function MembershipCard({
  plan,
  status = 'active',
  memberName,
  propertyName,
  memberSince,
  nextVisit,
  priceCents,
  interval = plan === 'glacier' ? 'quarter' : 'month',
  memberNumber,
  visits,
  showPerks,
  footer,
  className,
}: MembershipCardProps) {
  const t = useT();
  const f = useFormatters();
  const id = useId();
  const reduce = useReducedMotion();
  const gold = plan === 'glacier';

  const mx = useMotionValue(0.5);
  const my = useMotionValue(0.5);
  const rotateX = useSpring(useTransform(my, [0, 1], [6, -6]), { stiffness: 200, damping: 20 });
  const rotateY = useSpring(useTransform(mx, [0, 1], [-8, 8]), { stiffness: 200, damping: 20 });
  const sheenX = useTransform(mx, [0, 1], ['-30%', '130%']);

  const onMove = (event: PointerEvent<HTMLDivElement>) => {
    if (reduce || event.pointerType !== 'mouse') return;
    const rect = event.currentTarget.getBoundingClientRect();
    mx.set((event.clientX - rect.left) / rect.width);
    my.set((event.clientY - rect.top) / rect.height);
  };
  const reset = () => {
    mx.set(0.5);
    my.set(0.5);
  };

  const perks = [1, 2, 3].map((n) => t(`membership.${plan}.perk${n}`));
  const planName = t(`membership.${plan}`);

  return (
    <div className={cn('flex w-full max-w-[420px] flex-col gap-4', className)}>
      <div className="[perspective:1000px]">
        <motion.div
          onPointerMove={onMove}
          onPointerLeave={reset}
          style={{ rotateX: reduce ? 0 : rotateX, rotateY: reduce ? 0 : rotateY, transformStyle: 'preserve-3d' }}
          role="group"
          aria-labelledby={`${id}-plan`}
          className={cn(
            'relative aspect-[1.586] w-full overflow-hidden rounded-[22px] text-white',
            'shadow-[0_30px_60px_-24px_rgb(3_18_31/0.85),0_0_0_1px_rgb(255_255_255/0.12)_inset]',
            surfaces[plan],
          )}
        >
          <Facets gold={gold} />
          <Snowflake className={cn('absolute -right-10 -bottom-12 size-56', gold ? 'text-[#fde68a]/12' : 'text-[#bae6fd]/14')} />
          <motion.div
            aria-hidden
            className="pointer-events-none absolute inset-y-0 w-1/3 -skew-x-12 bg-[linear-gradient(90deg,transparent,rgb(255_255_255/0.14),transparent)]"
            style={{ left: reduce ? '-40%' : sheenX }}
          />
          <div aria-hidden className="absolute inset-0 rounded-[22px] ring-1 ring-white/10 ring-inset" />

          <div className="relative flex h-full flex-col justify-between p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                <LogoMark size={28} />
                <span className="font-mono text-[0.625rem] tracking-[0.28em] text-white/75">IAS FLORIDA</span>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-pill border border-white/20 bg-white/10 px-2.5 py-1 text-[0.6875rem] font-semibold backdrop-blur">
                <span aria-hidden className={cn('size-1.5 rounded-full', statusDot[status])} />
                {t(statusLabelKey('membership', status))}
              </span>
            </div>

            <div>
              <div className="font-mono text-[0.625rem] tracking-[0.24em] text-white/60 uppercase">
                {t(`membership.${plan}.tagline`)}
              </div>
              <div
                id={`${id}-plan`}
                className={cn(
                  'mt-1 font-display text-[2rem] leading-none font-normal tracking-[-0.02em] sm:text-[2.25rem]',
                  gold ? 'text-gradient-gold' : 'text-gradient-ice',
                )}
              >
                {planName}
              </div>
            </div>

            <div className="flex items-end justify-between gap-4">
              <div className="min-w-0">
                <div className="truncate text-[0.9375rem] font-semibold tracking-wide">{memberName}</div>
                <div className="truncate text-[0.6875rem] text-white/65 tabular-nums">
                  {propertyName ? `${propertyName} · ` : ''}
                  {memberSince ? `${t('membership.since')} ${f.date(memberSince, 'medium')}` : memberNumber}
                </div>
              </div>
              {priceCents !== undefined ? (
                <div className="shrink-0 text-right">
                  <span className="font-display text-2xl font-light tabular-nums">{f.money(priceCents).replace(/\.00$/, '')}</span>
                  <span className="text-caption text-white/70">
                    {t(interval === 'quarter' ? 'membership.perQuarter' : interval === 'year' ? 'membership.perYear' : 'membership.perMonth')}
                  </span>
                </div>
              ) : null}
            </div>
          </div>
        </motion.div>
      </div>

      {nextVisit || visits ? (
        <dl className="grid grid-cols-2 gap-3">
          {nextVisit ? (
            <div className="rounded-lg border border-border bg-surface-1 px-3.5 py-2.5">
              <dt className="text-[0.6875rem] font-semibold tracking-wide text-subtle uppercase">{t('membership.nextVisit')}</dt>
              <dd className="mt-0.5 text-sm font-semibold text-fg">{f.date(nextVisit, 'weekday')}</dd>
            </div>
          ) : null}
          {visits ? (
            <div className="rounded-lg border border-border bg-surface-1 px-3.5 py-2.5">
              <dt className="text-[0.6875rem] font-semibold tracking-wide text-subtle uppercase">{t('membership.visits')}</dt>
              <dd className="mt-1.5 flex items-center gap-2">
                <span className="flex flex-1 gap-1" aria-hidden>
                  {Array.from({ length: visits.total }, (_, i) => (
                    <span key={i} className={cn('h-1.5 flex-1 rounded-full', i < visits.used ? 'bg-primary' : 'bg-primary/18')} />
                  ))}
                </span>
                <span className="text-sm font-semibold text-fg tabular-nums">
                  {visits.used}/{visits.total}
                </span>
              </dd>
            </div>
          ) : null}
        </dl>
      ) : null}

      {showPerks ? (
        <ul className="flex flex-col gap-2">
          {perks.map((perk) => (
            <li key={perk} className="flex items-center gap-2.5 text-sm text-fg">
              <span className={cn('grid size-5 shrink-0 place-items-center rounded-full', gold ? 'bg-warning/18 text-warning' : 'bg-primary/15 text-primary')}>
                <Check aria-hidden className="size-3" strokeWidth={3.2} />
              </span>
              {perk}
            </li>
          ))}
        </ul>
      ) : null}
      {footer}
    </div>
  );
}
