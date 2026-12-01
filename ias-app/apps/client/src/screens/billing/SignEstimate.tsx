import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router';
import { motion } from 'motion/react';
import { PenLine, ShieldCheck, UserLock } from 'lucide-react';
import type { EstimateDto } from '@ias/shared';
import { Button, Card, Input, MoneyText, SignaturePad, Skeleton, addressToString, buttonClasses, useFormatters, type SignaturePadHandle } from '@ias/ui';
import { useEstimate, useSignEstimate } from '../../api/estimates';
import { usePortalMe } from '../../api/portal';
import { Page } from '../../components/Page';
import { LoadError, useErrorMessage } from '../../components/QueryState';
import { ApiError } from '../../lib/api';
import { COMPANY, telHref } from '../../lib/config';
import { estimateAwaitsDecision } from '../../lib/billing';
import { firstName } from '../../lib/visits';
import { useAppT } from '../../i18n';

export function SignEstimateScreen() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const t = useAppT();
  const query = useEstimate(id);
  const optionId = params.get('option');
  const back = { backTo: `/estimates/${id}`, backLabel: t('sealed.backToEstimate') };

  if (query.isPending) {
    return (
      <Page {...back} title={t('sign.title')} width="narrow">
        <Skeleton className="h-96 w-full rounded-xl" />
      </Page>
    );
  }
  if (query.isError) {
    return (
      <Page {...back} title={t('sign.title')} width="narrow">
        <LoadError error={query.error} onRetry={() => void query.refetch()} />
      </Page>
    );
  }
  const option = query.data.options.find((o) => o.id === optionId);
  if (!option && !query.data.signature) return <Navigate to={`/estimates/${id}`} replace />;
  return <SignForm estimate={query.data} optionId={optionId ?? ''} />;
}

function SignForm({ estimate, optionId }: { estimate: EstimateDto; optionId: string }) {
  const t = useAppT();
  const f = useFormatters();
  const me = usePortalMe();
  const sign = useSignEstimate(estimate.id);
  const errorMessage = useErrorMessage();
  const pad = useRef<SignaturePadHandle>(null);
  const [name, setName] = useState(me.data?.user.name ?? '');
  const [signature, setSignature] = useState<string | null>(null);
  const [errors, setErrors] = useState<{ name?: string; signature?: string; form?: string }>({});
  const [forbidden, setForbidden] = useState(false);
  const option = estimate.options.find((o) => o.id === optionId) ?? estimate.options.find((o) => o.approved);
  const profileName = me.data?.user.name;
  useEffect(() => {
    if (profileName) setName((current) => current || profileName);
  }, [profileName]);

  // Already signed (now or earlier): the sealed confirmation.
  if (estimate.signature) return <Sealed estimate={estimate} />;
  if (!option) return null;

  if (forbidden || !estimate.canSign || !estimateAwaitsDecision(estimate)) {
    return (
      <Page backTo={`/estimates/${estimate.id}`} backLabel={t('sealed.backToEstimate')} title={t('sign.title')} width="narrow">
        <Card padding="lg" className="flex flex-col items-start gap-3">
          <UserLock aria-hidden className="size-8 text-info" />
          <h2 className="font-display text-heading font-normal text-fg">{t('estimate.cantSign.title')}</h2>
          <p className="text-[0.9375rem] leading-relaxed text-muted">{t('estimate.cantSign.body')}</p>
          <a href={telHref()} className={buttonClasses({ variant: 'secondary', className: 'tabular-nums' })}>
            {t('common.callPhone', { phone: f.phone(COMPANY.phone) })}
          </a>
        </Card>
      </Page>
    );
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const png = signature ?? pad.current?.toDataURL() ?? null;
    const next: typeof errors = {};
    if (name.trim().length < 2) next.name = t('sign.needName');
    if (!png || pad.current?.isEmpty()) next.signature = t('sign.needSignature');
    setErrors(next);
    if (Object.keys(next).length || !png) return;
    try {
      await sign.mutateAsync({ optionId: option.id, signerName: name.trim(), signaturePng: png });
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) setForbidden(true);
      else setErrors({ form: errorMessage(error) });
    }
  };

  return (
    <Page backTo={`/estimates/${estimate.id}`} backLabel={t('sealed.backToEstimate')} eyebrow={estimate.numberLabel} title={t('sign.title')} width="narrow">
      <form className="flex flex-col gap-6" onSubmit={onSubmit} noValidate>
        <Card variant="glass" padding="lg">
          <div className="eyebrow text-accent">{t('sign.option')}</div>
          <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              <h2 className="font-display text-[1.5rem] leading-tight font-normal text-fg">{option.name}</h2>
              <p className="mt-1 text-sm text-muted">{estimate.title}</p>
            </div>
            <div className="text-left sm:text-right">
              <div className="text-caption text-subtle">{t('sign.total')}</div>
              <MoneyText cents={option.pricing.totalCents} size="display" />
            </div>
          </div>
          <p className="mt-3 border-t border-border pt-3 text-sm text-muted">{addressToString(estimate.property)}</p>
        </Card>

        <Input
          label={t('sign.name')}
          hint={t('sign.nameHint')}
          autoComplete="name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setErrors((x) => ({ ...x, name: undefined }));
          }}
          error={errors.name}
          maxLength={120}
        />

        <SignaturePad
          ref={pad}
          label={t('sign.signature')}
          signerName={name || undefined}
          onChange={(png) => {
            setSignature(png);
            if (png) setErrors((x) => ({ ...x, signature: undefined }));
          }}
          error={errors.signature}
          disabled={sign.isPending}
        />

        <p className="rounded-lg border border-border bg-surface-2/60 p-3.5 text-sm leading-relaxed text-muted">
          {t('sign.legal', { address: addressToString(estimate.property) })}
        </p>

        {errors.form ? (
          <p role="alert" className="rounded-md border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
            {errors.form}
          </p>
        ) : null}

        <Button type="submit" size="lg" fullWidth loading={sign.isPending} iconLeft={<PenLine aria-hidden />}>
          {sign.isPending ? t('sign.submitting') : t('sign.submit')}
        </Button>
      </form>
    </Page>
  );
}

function Sealed({ estimate }: { estimate: EstimateDto }) {
  const t = useAppT();
  const f = useFormatters();
  const headingRef = useRef<HTMLParagraphElement>(null);
  // The form is gone: bring the confirmation into view and give it focus for screen readers.
  useEffect(() => {
    window.scrollTo({ top: 0 });
    headingRef.current?.focus({ preventScroll: true });
  }, []);
  const sig = estimate.signature!;
  const option = estimate.options.find((o) => o.id === estimate.approvedOptionId) ?? estimate.options.find((o) => o.approved);
  return (
    <Page title={estimate.title} eyebrow={estimate.numberLabel} width="narrow">
      <Card variant="glass" padding="lg" className="overflow-hidden text-center">
        <span aria-hidden className="pointer-events-none absolute -top-24 left-1/2 size-72 -translate-x-1/2 rounded-full bg-success/16 blur-3xl" />
        <div className="relative flex flex-col items-center">
          <motion.span
            initial={{ scale: 0.5, rotate: -12, opacity: 0 }}
            animate={{ scale: 1, rotate: 0, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 240, damping: 16 }}
            className="grid size-24 place-items-center rounded-full border border-success/35 bg-success/12 text-success shadow-[0_0_60px_-10px_rgb(52_211_153/0.6)]"
          >
            <ShieldCheck aria-hidden className="size-12" strokeWidth={1.5} />
          </motion.span>
          <p ref={headingRef} tabIndex={-1} role="status" className="mt-5 font-display text-title font-normal text-fg outline-none">
            {t('sealed.title')}
          </p>
          <p className="mt-2 max-w-sm text-[0.9375rem] text-muted">{t('sealed.body', { name: firstName(sig.signerName) })}</p>
          {option ? (
            <div className="mt-6 w-full rounded-xl border border-border bg-surface-1 p-4 text-left">
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-semibold text-fg">{option.name}</span>
                <MoneyText cents={option.pricing.totalCents} size="lg" strong />
              </div>
              <p className="mt-1 text-sm text-muted">{estimate.title}</p>
            </div>
          ) : null}
          <dl className="mt-4 grid w-full grid-cols-1 gap-2 text-left text-sm sm:grid-cols-2">
            <div className="rounded-lg bg-fg/[0.04] px-3.5 py-2.5">
              <dt className="text-caption text-subtle">{t('sealed.signedBy', { name: '' }).trim()}</dt>
              <dd className="font-semibold text-fg">{sig.signerName}</dd>
            </div>
            <div className="rounded-lg bg-fg/[0.04] px-3.5 py-2.5">
              <dt className="text-caption text-subtle">{t('common.date')}</dt>
              <dd className="font-semibold text-fg">{f.dateTime(sig.signedAt)}</dd>
            </div>
            <div className="rounded-lg bg-fg/[0.04] px-3.5 py-2.5 sm:col-span-2">
              <dt className="text-caption text-subtle">{t('sealed.seal')}</dt>
              <dd className="truncate font-mono text-caption text-fg" title={sig.snapshotSha256}>
                {sig.snapshotSha256}
              </dd>
            </div>
          </dl>
          <div className="mt-6 flex w-full flex-col gap-3 sm:flex-row sm:justify-center">
            <Link to={`/estimates/${estimate.id}`} className={buttonClasses({ variant: 'outline' })}>
              {t('sealed.backToEstimate')}
            </Link>
            <Link to="/" className={buttonClasses({})}>
              {t('common.goHome')}
            </Link>
          </div>
        </div>
      </Card>
    </Page>
  );
}
