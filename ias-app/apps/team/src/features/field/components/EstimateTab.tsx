import { useState } from 'react';
import { Link } from 'react-router';
import { ChevronRight, FilePlus2, FileSignature, PenLine } from 'lucide-react';
import type { JobDetailDto } from '@ias/shared';
import { Button, EmptyState, StatusPill, buttonClasses, useFormatters } from '@ias/ui';
import { CreateEstimateSheet } from '../../estimates/components/CreateEstimateSheet';
import { useFieldT } from '../i18n';

/** Estimates for this job: open one, let the customer sign it here, or start a new one. */
export function EstimateTab({ job }: { job: JobDetailDto }) {
  const t = useFieldT();
  const f = useFormatters();
  const [creating, setCreating] = useState(false);
  const returnTo = `/field/jobs/${job.id}?tab=estimate`;
  const canCreate = job.status !== 'completed' && job.status !== 'canceled';
  const estimates = [...job.estimates].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );

  return (
    <div className="flex flex-col gap-4">
      {estimates.length === 0 ? (
        <EmptyState
          icon={<FileSignature aria-hidden />}
          title={t('field.estimate.none')}
          description={t('field.estimate.noneHint')}
          action={
            canCreate ? (
              <Button
                size="lg"
                onClick={() => setCreating(true)}
                iconLeft={<FilePlus2 aria-hidden />}
              >
                {t('field.estimate.create')}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {estimates.map((estimate) => {
            const signable =
              estimate.status === 'sent' ||
              estimate.status === 'viewed' ||
              estimate.status === 'draft';
            return (
              <li
                key={estimate.id}
                className="rounded-xl border border-border bg-surface-1 shadow-card"
              >
                <Link
                  to={`/estimates/${estimate.id}?from=${encodeURIComponent(returnTo)}`}
                  className="flex items-center gap-3 rounded-t-xl p-4 transition-colors hover:bg-fg/3"
                >
                  <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-primary/12 text-primary">
                    <FileSignature aria-hidden className="size-5.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-fg">{estimate.title}</span>
                      <StatusPill kind="estimate" status={estimate.status} size="sm" />
                    </span>
                    <span className="mt-0.5 block text-sm text-muted">
                      {estimate.displayNumber} ·{' '}
                      {estimate.signedAt
                        ? t('field.estimate.signedOn', { date: f.dateTime(estimate.signedAt) })
                        : estimate.sentAt
                          ? t('field.estimate.sentOn', { date: f.dateTime(estimate.sentAt) })
                          : t('field.estimate.createdOn', { date: f.dateTime(estimate.createdAt) })}
                    </span>
                  </span>
                  <ChevronRight aria-hidden className="size-5 shrink-0 text-subtle" />
                </Link>
                {signable && canCreate ? (
                  <div className="flex gap-2 border-t border-border px-4 py-3">
                    <Link
                      to={`/estimates/${estimate.id}?from=${encodeURIComponent(returnTo)}`}
                      className={buttonClasses({ variant: 'outline', className: 'h-12 flex-1' })}
                    >
                      {estimate.status === 'draft'
                        ? t('field.estimate.edit')
                        : t('field.estimate.open')}
                    </Link>
                    <Link
                      to={`/estimates/${estimate.id}/sign?from=${encodeURIComponent(returnTo)}`}
                      className={buttonClasses({ variant: 'primary', className: 'h-12 flex-1' })}
                    >
                      <PenLine aria-hidden />
                      {t('field.estimate.customerSigns')}
                    </Link>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {estimates.length > 0 && canCreate ? (
        <Button
          variant="outline"
          size="lg"
          fullWidth
          onClick={() => setCreating(true)}
          iconLeft={<FilePlus2 aria-hidden />}
        >
          {t('field.estimate.createAnother')}
        </Button>
      ) : null}
      <CreateEstimateSheet
        open={creating}
        onClose={() => setCreating(false)}
        job={{
          id: job.id,
          summary: job.summary,
          customerLanguage: job.customer.language,
          displayNumber: job.displayNumber,
        }}
        returnTo={returnTo}
      />
    </div>
  );
}
