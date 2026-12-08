import { BadgeCheck, Info, TrendingUp } from 'lucide-react';
import type { EstimateOptionPricingDto, Language } from '@ias/shared';
import { MoneyText, Spinner, cn, useFormatters } from '@ias/ui';
import { AnimatedNumber } from '../../../lib/motion';
import { useEstimatesT, type EstimatesKey } from '../i18n';
import {
  marginRatio,
  memberSavingsCents,
  ruleNotes,
  totalsRows,
  type TotalsRowKind,
} from '../totals';

const KIND_LABEL: Partial<Record<TotalsRowKind, EstimatesKey>> = {
  items: 'estimates.totals.items',
  discount: 'estimates.totals.discount',
  tax: 'estimates.totals.tax',
};

export interface TotalsCardProps {
  pricing: EstimateOptionPricingDto;
  /** Language of the rows (the customer's on the signing screen). */
  language: Language;
  showCosts?: boolean;
  updating?: boolean;
  /** Bigger type for the customer-facing view. */
  large?: boolean;
  className?: string;
}

/** What the option costs the customer, computed by the API: items, automatic fees and discounts, tax and total. */
export function TotalsCard({
  pricing,
  language,
  showCosts,
  updating,
  large,
  className,
}: TotalsCardProps) {
  const t = useEstimatesT();
  const f = useFormatters();
  const rows = totalsRows(pricing, language);
  const total = rows.find((r) => r.kind === 'total');
  const notes = ruleNotes(pricing.appliedRules, language);
  const savings = memberSavingsCents(pricing.appliedRules);
  const ratio = showCosts ? marginRatio(pricing) : null;

  return (
    <div
      className={cn('rounded-xl border border-border bg-surface-2/70', className)}
      aria-busy={updating || undefined}
    >
      <dl className={cn('flex flex-col gap-2 px-4 pt-3.5', large ? 'text-base' : 'text-sm')}>
        {rows
          .filter((r) => r.kind !== 'total')
          .map((row) => (
            <div key={row.id} className="flex items-baseline justify-between gap-4">
              <dt className={cn(row.kind === 'automatic' ? 'text-fg' : 'text-muted')}>
                {row.label ?? t(KIND_LABEL[row.kind]!)}
              </dt>
              <dd>
                <MoneyText
                  cents={row.cents}
                  tone={row.kind === 'items' || row.kind === 'tax' ? 'muted' : 'auto'}
                  size={large ? 'lg' : 'md'}
                  className="whitespace-nowrap"
                />
              </dd>
            </div>
          ))}
      </dl>
      <div className="mt-3 flex items-end justify-between gap-4 border-t border-border px-4 py-3.5">
        <div className="flex items-center gap-2">
          <span className="eyebrow text-subtle">{t('estimates.totals.total')}</span>
          {updating ? (
            <Spinner className="text-primary" label={t('estimates.totals.updating')} />
          ) : null}
        </div>
        {total ? (
          <AnimatedNumber
            value={total.cents}
            fromZero={false}
            duration={0.6}
            format={(v) => f.money(Math.round(v))}
            className={cn(
              'whitespace-nowrap text-fg',
              large ? 'font-display text-[2.5rem] leading-none font-light tracking-[-0.03em]' : 'text-2xl font-bold tracking-tight',
            )}
          />
        ) : null}
      </div>
      {savings > 0 || notes.length ? (
        <ul className="flex flex-col gap-1.5 border-t border-border px-4 py-3">
          {savings > 0 ? (
            <li className="flex items-start gap-2 text-caption font-semibold text-success">
              <BadgeCheck aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              {t('estimates.totals.memberSaves', { amount: f.money(savings) })}
            </li>
          ) : null}
          {notes.map((note) => (
            <li key={note.code} className="flex items-start gap-2 text-caption text-muted">
              <Info aria-hidden className="mt-0.5 size-3.5 shrink-0 text-primary" />
              <span>
                {note.label}
                {note.cents ? ` · ${f.money(note.cents)}` : ''}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {showCosts && pricing.costCents !== undefined ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-b-xl border-t border-dashed border-violet/40 bg-violet/8 px-4 py-2.5 text-caption">
          <span className="flex items-center gap-1.5 font-semibold text-violet">
            <TrendingUp aria-hidden className="size-3.5" />
            {t('estimates.totals.ownerOnly')}
          </span>
          <span className="flex gap-3 text-muted tabular-nums">
            <span>
              {t('estimates.totals.cost')}:{' '}
              {pricing.costCents == null ? '—' : f.money(pricing.costCents)}
            </span>
            <span className="font-semibold text-fg">
              {t('estimates.totals.margin')}:{' '}
              {pricing.marginCents == null ? '—' : f.money(pricing.marginCents)}
              {ratio !== null ? ` (${f.percent(ratio)})` : ''}
            </span>
          </span>
        </div>
      ) : null}
    </div>
  );
}
