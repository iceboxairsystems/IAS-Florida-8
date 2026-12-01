import { Lock, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { EstimateSignatureDto } from '@ias/shared';
import { cn, useFormatters } from '@ias/ui';
import { useEstimatesT } from '../i18n';
import { shortHash } from '../totals';

/** Proof that the signed copy is sealed: who signed, when, where, and the short seal hash. */
export function SealedCard({
  signature,
  optionName,
  className,
}: {
  signature: EstimateSignatureDto;
  optionName?: string;
  className?: string;
}) {
  const t = useEstimatesT();
  const f = useFormatters();
  const ok = signature.sealVerified;
  return (
    <section
      className={cn(
        'relative overflow-hidden rounded-xl border p-4 sm:p-5',
        ok ? 'border-success/35 bg-success/8' : 'border-danger/40 bg-danger/10',
        className,
      )}
      aria-label={t('estimates.sealed.title')}
    >
      <div className="flex items-start gap-3.5">
        <span
          className={cn(
            'grid size-12 shrink-0 place-items-center rounded-full',
            ok ? 'bg-success/15 text-success' : 'bg-danger/15 text-danger',
          )}
        >
          {ok ? (
            <ShieldCheck aria-hidden className="size-6" />
          ) : (
            <ShieldAlert aria-hidden className="size-6" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-heading leading-tight">
              {ok ? t('estimates.sealed.title') : t('estimates.sealed.broken')}
            </h2>
            <span className="inline-flex items-center gap-1 rounded-pill bg-fg/8 px-2 py-0.5 text-caption font-semibold text-muted">
              <Lock aria-hidden className="size-3" />
              {t('estimates.sealed.readOnly')}
            </span>
          </div>
          <p className="mt-1 text-sm text-muted">
            {t('estimates.sealed.by', {
              name: signature.signerName,
              date: f.dateTime(signature.signedAt),
            })}
            {optionName ? ` · ${optionName}` : ''}
          </p>
          <p className="text-caption text-subtle">
            {signature.signedVia === 'technician_device'
              ? t('estimates.sealed.viaDevice')
              : t('estimates.sealed.viaApp')}
          </p>
          <p className="mt-2.5 inline-flex items-center gap-2 rounded-md bg-surface-1/70 px-2.5 py-1.5 font-mono text-[0.8125rem] text-fg ring-1 ring-border">
            <span className="text-subtle">{t('estimates.sealed.hash')}</span>
            <span title={signature.snapshotSha256}>{shortHash(signature.snapshotSha256)}</span>
          </p>
        </div>
      </div>
    </section>
  );
}
