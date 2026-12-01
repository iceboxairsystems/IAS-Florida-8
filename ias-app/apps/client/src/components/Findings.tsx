import { ChevronDown, CircleAlert, CircleCheck, Wrench } from 'lucide-react';
import { DEFAULT_READINGS, checklistItemLabel, type FindingResult } from '@ias/shared';
import { StatusPill, cn, useI18n } from '@ias/ui';
import { useAppT } from '../i18n';

export interface FindingLike {
  id: string;
  overall: FindingResult;
  checklist: { item: string; result: FindingResult; note?: string }[];
  readings: Record<string, string | number>;
  notes: string | null;
}

const resultIcon: Record<FindingResult, { icon: typeof CircleCheck; className: string }> = {
  ok: { icon: CircleCheck, className: 'text-success' },
  attention: { icon: CircleAlert, className: 'text-warning' },
  repair: { icon: Wrench, className: 'text-danger' },
};

const order: Record<FindingResult, number> = { repair: 0, attention: 1, ok: 2 };

/** One check-up: overall result, the items that need attention first, notes and readings. */
export function FindingCard({ finding, title, className }: { finding: FindingLike; title?: string; className?: string }) {
  const t = useAppT();
  const { language } = useI18n();
  const items = [...finding.checklist].sort((a, b) => order[a.result] - order[b.result]);
  const issues = items.filter((i) => i.result !== 'ok');
  const fine = items.filter((i) => i.result === 'ok');
  // Lots of "good" items: show the problems first and fold the rest.
  const fold = issues.length > 0 && fine.length > 3;
  const renderItem = (item: (typeof items)[number], index: number) => {
    const meta = resultIcon[item.result];
    const Icon = meta.icon;
    return (
      <li key={`${item.item}-${index}`} className="flex gap-3 py-2.5">
        <Icon aria-hidden className={cn('mt-0.5 size-4.5 shrink-0', meta.className)} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="text-sm font-semibold text-fg">{checklistItemLabel(item.item, language)}</span>
            <span className={cn('text-caption font-semibold', meta.className)}>{t(`status.finding.${item.result}`)}</span>
          </div>
          {item.note ? <p className="mt-0.5 text-sm text-muted">{item.note}</p> : null}
        </div>
      </li>
    );
  };
  const readings = Object.entries(finding.readings ?? {});

  return (
    <article className={cn('rounded-xl border border-border bg-surface-1 p-4 shadow-card sm:p-5', className)}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-sans text-base font-bold tracking-normal text-fg">{title ?? t('visit.general')}</h3>
        <StatusPill kind="finding" status={finding.overall} />
      </header>
      {finding.notes ? <p className="mt-3 text-[0.9375rem] leading-relaxed text-fg">{finding.notes}</p> : null}
      {items.length ? (
        <ul className="mt-3 flex flex-col divide-y divide-border border-t border-border">
          {(fold ? issues : items).map(renderItem)}
        </ul>
      ) : null}
      {fold ? (
        <details className="group border-t border-border">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 text-sm font-semibold text-success [&::-webkit-details-marker]:hidden">
            <CircleCheck aria-hidden className="size-4.5 shrink-0" />
            <span className="flex-1">{fine.length === 1 ? t('visit.allGoodOne') : t('visit.allGood', { count: fine.length })}</span>
            <ChevronDown aria-hidden className="size-4 text-subtle transition-transform group-open:rotate-180" />
          </summary>
          <ul className="flex flex-col divide-y divide-border">{fine.map(renderItem)}</ul>
        </details>
      ) : null}
      {readings.length ? (
        <details className="group mt-3 rounded-lg border border-border bg-surface-2/50">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 text-sm font-semibold text-muted [&::-webkit-details-marker]:hidden">
            {t('visit.readings')}
            <ChevronDown aria-hidden className="size-4 transition-transform group-open:rotate-180" />
          </summary>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 px-3 pb-3">
            {readings.map(([key, value]) => {
              const template = DEFAULT_READINGS.find((r) => r.key === key);
              return (
                <div key={key} className="min-w-0">
                  <dt className="truncate text-[0.6875rem] font-semibold tracking-wide text-subtle uppercase">
                    {template ? template.label[language] : key.replace(/_/g, ' ')}
                  </dt>
                  <dd className="text-sm font-medium text-fg tabular-nums">
                    {value}
                    {template ? ` ${template.unit}` : ''}
                  </dd>
                </div>
              );
            })}
          </dl>
        </details>
      ) : null}
    </article>
  );
}
