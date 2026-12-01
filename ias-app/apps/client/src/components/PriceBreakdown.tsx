import type { ReactNode } from 'react';
import { Info } from 'lucide-react';
import type { AppliedRule, EstimateOptionDto, LineKind } from '@ias/shared';
import { MoneyText, cn, useFormatters, useI18n } from '@ias/ui';
import { automaticLineName, explainAppliedRule, percentFromBps, ruleForLine } from '../lib/billing';
import { useAppT } from '../i18n';

export interface BreakdownLine {
  id: string;
  kind: LineKind;
  description: string;
  quantity: number;
  unitPriceCents: number;
  amountCents: number;
  automatic: boolean;
}

/** Line items, then the automatic fees and discounts with a plain-words reason under each. */
export function LineList({ lines, rules, className, when = 'bill' }: { lines: BreakdownLine[]; rules: AppliedRule[]; className?: string; when?: 'bill' | 'quote' }) {
  const t = useAppT();
  const f = useFormatters();
  const { language } = useI18n();
  const manual = lines.filter((l) => !l.automatic);
  const automatic = lines.filter((l) => l.automatic);
  return (
    <ul className={cn('flex flex-col divide-y divide-border', className)}>
      {manual.map((line) => (
        <li key={line.id} className="flex items-start justify-between gap-4 py-2.5">
          <div className="min-w-0">
            <p className="text-sm leading-snug font-medium text-fg">{line.description}</p>
            {line.quantity !== 1 ? (
              <p className="text-caption text-subtle tabular-nums">
                {t('bill.qty', { qty: f.number(line.quantity), price: f.money(line.unitPriceCents) })}
              </p>
            ) : null}
          </div>
          <MoneyText cents={line.amountCents} className="shrink-0" />
        </li>
      ))}
      {automatic.map((line) => {
        const rule = ruleForLine(line.kind, rules);
        return (
          <li key={line.id} className="flex flex-col gap-1 py-2.5">
            <div className="flex items-start justify-between gap-4">
              <p className="text-sm leading-snug font-semibold text-fg">{automaticLineName(line.kind, language) ?? line.description}</p>
              <MoneyText cents={line.amountCents} className="shrink-0" strong={line.amountCents < 0} />
            </div>
            {rule ? (
              <p className="flex gap-1.5 text-caption leading-relaxed text-muted">
                <Info aria-hidden className="mt-px size-3.5 shrink-0 text-primary" />
                {explainAppliedRule(rule, language, {}, when)}
              </p>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** Rules that waived something have no line; explain them too ("No diagnostic charge: …"). */
export function WaivedRules({
  rules,
  className,
  when = 'bill',
  exclude = [],
}: {
  rules: AppliedRule[];
  className?: string;
  when?: 'bill' | 'quote';
  /** Codes already explained elsewhere on the page. */
  exclude?: string[];
}) {
  const { language } = useI18n();
  const waived = rules.filter((r) => isWaivedRule(r.code) && !exclude.includes(r.code));
  if (!waived.length) return null;
  return (
    <ul className={cn('flex flex-col gap-1.5', className)}>
      {waived.map((rule) => (
        <li key={rule.code} className="flex gap-2 rounded-md bg-success/10 px-3 py-2 text-caption leading-relaxed text-fg">
          <Info aria-hidden className="mt-px size-3.5 shrink-0 text-success" />
          {explainAppliedRule(rule.code, language, {}, when)}
        </li>
      ))}
    </ul>
  );
}

export function isWaivedRule(code: string): boolean {
  return code.includes('_waived_') || code === 'commercial_agreement_pricing';
}

export interface Totals {
  itemsCents: number;
  feesCents: number;
  discountCents: number;
  taxableBaseCents: number;
  taxCents: number;
  totalCents: number;
  taxRateBps?: number;
}

/** Subtotal, fees, discounts, tax and total. */
export function TotalsList({ totals, children, className }: { totals: Totals; children?: ReactNode; className?: string }) {
  const t = useAppT();
  const rateBps =
    totals.taxRateBps ?? (totals.taxableBaseCents > 0 ? Math.round((totals.taxCents / totals.taxableBaseCents) * 10_000) : 0);
  return (
    <dl className={cn('flex flex-col gap-1.5 text-sm', className)}>
      {totals.itemsCents ? <Row label={t('bill.items')} cents={totals.itemsCents} /> : null}
      {totals.feesCents ? <Row label={t('bill.fees')} cents={totals.feesCents} /> : null}
      {totals.discountCents ? <Row label={t('bill.discounts')} cents={-totals.discountCents} /> : null}
      <Row label={rateBps ? t('bill.tax', { rate: percentFromBps(rateBps) }) : t('bill.tax', { rate: '0%' })} cents={totals.taxCents} />
      <div className="mt-1.5 flex items-baseline justify-between gap-4 border-t border-border pt-2.5">
        <dt className="font-semibold text-fg">{t('bill.total')}</dt>
        <dd>
          <MoneyText cents={totals.totalCents} size="lg" strong />
        </dd>
      </div>
      {children}
    </dl>
  );
}

function Row({ label, cents }: { label: string; cents: number }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-muted">{label}</dt>
      <dd>
        <MoneyText cents={cents} tone={cents < 0 ? 'success' : 'muted'} />
      </dd>
    </div>
  );
}

/** Estimate option lines in the shape LineList wants. */
export function optionLines(option: EstimateOptionDto): BreakdownLine[] {
  return [
    ...option.lines.map((l) => ({
      id: l.id,
      kind: l.kind,
      description: l.description,
      quantity: l.quantity,
      unitPriceCents: l.unitPriceCents,
      amountCents: l.amountCents,
      automatic: false,
    })),
    ...option.pricing.automaticLines.map((l, index) => ({
      id: `auto-${index}`,
      kind: l.kind,
      description: l.description,
      quantity: 1,
      unitPriceCents: l.amountCents,
      amountCents: l.amountCents,
      automatic: true,
    })),
  ];
}
