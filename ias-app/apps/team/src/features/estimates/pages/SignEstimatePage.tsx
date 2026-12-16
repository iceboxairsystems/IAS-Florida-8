/**
 * The customer signs on the technician's phone. A full-screen view the
 * technician hands over: large text in the customer's language, the options,
 * what each costs, the terms, a name and a signature. The API seals a copy
 * that can never change; the success screen shows the seal.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { motion } from 'motion/react';
import {
  ArrowLeft,
  Check,
  CircleCheckBig,
  FileCheck2,
  Lock,
  PenLine,
  ShieldCheck,
  Star,
  X,
} from 'lucide-react';
import type { EstimateDto, EstimateOptionDto, Language } from '@ias/shared';
import {
  Button,
  ErrorState,
  I18nProvider,
  Input,
  LanguageToggle,
  Logo,
  MoneyText,
  Portal,
  RadioCards,
  SignaturePad,
  Skeleton,
  Spinner,
  cn,
  useFormatters,
  useI18n,
  useToast,
  type SignaturePadHandle,
} from '@ias/ui';
import { errorMessage } from '../../../lib/errors';
import { haptic } from '../../../lib/haptics';
import { EASE_OUT } from '../../../lib/motion';
import { mergeDictionaries } from '../../../i18n';
import { paymentsDictionaries } from '../../payments/i18n';
import { useEstimate, useSendEstimate, useSignEstimate } from '../api';
import { TotalsCard } from '../components/TotalsCard';
import { estimateDictionaries, useEstimatesT } from '../i18n';
import { defaultOptionId, shortHash, unpricedLines } from '../totals';
import { safeFrom } from './EstimateBuilderPage';
import { usePageTitle } from '../../../lib/title';

const signDictionaries = mergeDictionaries(estimateDictionaries, paymentsDictionaries);

type Step = 'review' | 'sign' | 'done';

/** Sticky bottom action: the content fades out behind it so nothing reads through the button. */
const FOOTER =
  'sticky bottom-0 z-10 -mx-4 mt-auto bg-[linear-gradient(to_top,var(--ias-bg)_70%,transparent)] px-4 pt-6 pb-[max(0.75rem,var(--ias-safe-bottom))] sm:-mx-6 sm:px-6';

export function SignEstimatePage() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const from = safeFrom(params.get('from'));
  const query = useEstimate(id);
  const { language: appLanguage } = useI18n();
  const [chosenLanguage, setChosenLanguage] = useState<Language | null>(null);
  const language = chosenLanguage ?? query.data?.customer.language ?? appLanguage;
  const exitTo = from ?? `/estimates/${id}`;
  const toast = useToast();
  usePageTitle(query.data ? `${query.data.numberLabel} · ${query.data.title}` : null);

  // The customer is holding the phone: clear the technician's pending messages.
  useEffect(() => {
    toast.dismiss();
  }, [toast]);

  useEffect(() => {
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
      document.documentElement.lang = appLanguage;
    };
  }, [appLanguage]);

  return (
    <Portal>
      <I18nProvider
        dictionaries={signDictionaries}
        language={language}
        onLanguageChange={setChosenLanguage}
        storageKey={null}
      >
        <div
          className="fixed inset-0 z-[75] overflow-y-auto overscroll-contain bg-bg text-fg"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sign-title"
        >
          <div aria-hidden className="aurora pointer-events-none fixed inset-0 opacity-60" />
          <div className="relative mx-auto flex min-h-full w-full max-w-3xl flex-col px-4 pb-[max(1.5rem,var(--ias-safe-bottom))] sm:px-6">
            {query.isPending ? (
              <SignSkeleton />
            ) : query.isError ? (
              <div className="py-20">
                <ErrorState onRetry={() => void query.refetch()} retrying={query.isFetching} />
              </div>
            ) : (
              <SignFlow estimate={query.data} onExit={() => navigate(exitTo)} exitTo={exitTo} />
            )}
          </div>
        </div>
      </I18nProvider>
    </Portal>
  );
}

function SignSkeleton() {
  return (
    <div className="flex flex-col gap-4 pt-20">
      <Skeleton className="h-6 w-40 rounded-md" />
      <Skeleton className="h-12 w-3/4 rounded-md" />
      <Skeleton className="h-40 rounded-xl" />
      <Skeleton className="h-40 rounded-xl" />
    </div>
  );
}

function TopBar({
  estimate,
  onExit,
  step,
  onBack,
}: {
  estimate: EstimateDto;
  onExit: () => void;
  step: Step;
  onBack?: () => void;
}) {
  const t = useEstimatesT();
  return (
    <header className="sticky top-0 z-10 -mx-4 mb-2 flex items-center gap-2 border-b border-border/60 bg-bg/85 px-4 pt-[max(0.5rem,var(--ias-safe-top))] pb-2 backdrop-blur-xl sm:-mx-6 sm:px-6">
      {onBack ? (
        <button
          type="button"
          onClick={onBack}
          className="grid size-12 place-items-center rounded-full hover:bg-fg/7"
          aria-label={t('estimates.sign.backToOptions')}
        >
          <ArrowLeft aria-hidden className="size-6" />
        </button>
      ) : (
        <>
          <span className="sm:hidden">
            <Logo variant="mark" size="sm" />
          </span>
          <span className="hidden sm:block">
            <Logo size="sm" />
          </span>
        </>
      )}
      <div className="min-w-0 flex-1 text-center">
        <span className="text-caption font-semibold tracking-wide whitespace-nowrap text-subtle uppercase">
          {estimate.numberLabel}
        </span>
        {step !== 'done' ? (
          <div className="mx-auto mt-1 flex w-24 gap-1" aria-hidden>
            <span className="h-1 flex-1 rounded-full bg-primary" />
            <span
              className={cn('h-1 flex-1 rounded-full', step === 'sign' ? 'bg-primary' : 'bg-fg/15')}
            />
          </div>
        ) : null}
      </div>
      <LanguageToggle size="md" />
      <button
        type="button"
        onClick={onExit}
        className="grid size-12 place-items-center rounded-full hover:bg-fg/7"
        aria-label={t('estimates.sign.close')}
      >
        <X aria-hidden className="size-6" />
      </button>
    </header>
  );
}

function SignFlow({
  estimate,
  onExit,
  exitTo,
}: {
  estimate: EstimateDto;
  onExit: () => void;
  exitTo: string;
}) {
  const t = useEstimatesT();
  const initialStep: Step = estimate.status === 'approved' ? 'done' : 'review';
  const [step, setStep] = useState<Step>(initialStep);
  const [optionId, setOptionId] = useState<string | null>(() => defaultOptionId(estimate.options));
  const option = estimate.options.find((o) => o.id === optionId) ?? null;
  const scrollTop = () =>
    document
      .querySelector('[aria-labelledby="sign-title"]')
      ?.scrollTo({ top: 0, behavior: 'smooth' });
  const go = (next: Step) => {
    setStep(next);
    scrollTop();
  };

  const blocked =
    estimate.status === 'declined' || estimate.status === 'void' || estimate.status === 'expired'
      ? t(`estimates.closed.${estimate.status}`)
      : null;

  return (
    <>
      <TopBar
        estimate={estimate}
        onExit={onExit}
        step={step}
        onBack={step === 'sign' ? () => go('review') : undefined}
      />
      {/* Each step slides in on its own; the next step never waits for the previous one to animate out. */}
      <motion.div
        key={step}
        initial={{ opacity: 0, x: 24 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        className="flex flex-1 flex-col"
      >
        {blocked ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 py-16 text-center">
            <Lock aria-hidden className="size-10 text-warning" />
            <h1 id="sign-title" className="font-display text-title">
              {blocked}
            </h1>
            <Button size="lg" onClick={onExit}>
              {t('estimates.sign.close')}
            </Button>
          </div>
        ) : step === 'done' ? (
          <DoneStep estimate={estimate} onExit={onExit} exitTo={exitTo} />
        ) : step === 'review' ? (
          <ReviewStep
            estimate={estimate}
            option={option}
            onOption={setOptionId}
            onContinue={() => go('sign')}
          />
        ) : option ? (
          <SignStep estimate={estimate} option={option} onSigned={() => go('done')} />
        ) : null}
      </motion.div>
      <span className="sr-only" aria-live="polite">
        {step === 'sign'
          ? t('estimates.sign.stepSign')
          : step === 'done'
            ? t('estimates.sign.doneTitle')
            : ''}
      </span>
    </>
  );
}

function OptionLines({ option }: { option: EstimateOptionDto }) {
  const t = useEstimatesT();
  const lines = [...option.lines].sort((a, b) => a.sortOrder - b.sortOrder);
  const shown = lines.slice(0, 6);
  return (
    <ul className="mt-3 flex flex-col gap-1.5">
      {shown.map((line) => (
        <li key={line.id} className="flex items-start gap-2 text-[0.9375rem] text-muted">
          <Check aria-hidden className="mt-1 size-4 shrink-0 text-primary" strokeWidth={3} />
          <span>
            {line.description}
            {line.quantity !== 1 ? <span className="text-subtle"> × {line.quantity}</span> : null}
          </span>
        </li>
      ))}
      {lines.length > shown.length ? (
        <li className="pl-6 text-sm text-subtle">
          {t('estimates.sign.moreItems', { count: lines.length - shown.length })}
        </li>
      ) : null}
    </ul>
  );
}

function ReviewStep({
  estimate,
  option,
  onOption,
  onContinue,
}: {
  estimate: EstimateDto;
  option: EstimateOptionDto | null;
  onOption: (id: string) => void;
  onContinue: () => void;
}) {
  const t = useEstimatesT();
  const f = useFormatters();
  const { language } = useI18n();
  const draft = estimate.status === 'draft';
  const send = useSendEstimate(estimate.id);
  const [error, setError] = useState<string | null>(null);
  const empty = estimate.options.filter((o) => o.lines.length === 0);
  // A chosen option with a "quote on site" item still at $0 can't be signed.
  const unpriced = option ? unpricedLines(option) : [];
  const validUntil = estimate.validUntil;

  const proceed = () => {
    if (!option) return;
    if (!draft) {
      onContinue();
      return;
    }
    // A draft is finalized (sent) first: the API only seals what was sent, and it sets "valid until".
    setError(null);
    send.mutate(undefined, {
      onSuccess: onContinue,
      onError: (e) => setError(errorMessage(e, t('estimates.error.generic'))),
    });
  };

  return (
    <div className="flex flex-1 flex-col gap-6 pt-4">
      <div>
        <p className="eyebrow text-accent">{t('estimates.sign.eyebrow')}</p>
        <h1
          id="sign-title"
          className="mt-2 font-display text-[2rem] leading-[1.1] font-normal tracking-tight sm:text-display"
        >
          {estimate.title}
        </h1>
        <p className="mt-2 text-lg text-muted">
          {t('estimates.sign.preparedFor', { name: estimate.customer.displayName })}
          <span className="block text-base text-subtle">
            {estimate.property.line1}, {estimate.property.city}
          </span>
        </p>
        {estimate.message ? (
          <blockquote className="mt-4 rounded-xl border-l-4 border-primary bg-surface-1/80 px-4 py-3 text-[1.0625rem] whitespace-pre-line text-fg">
            {estimate.message}
          </blockquote>
        ) : null}
      </div>

      <RadioCards
        legend={
          <span className="font-display text-[1.375rem] font-normal">
            {t('estimates.sign.chooseOption')}
          </span>
        }
        value={option?.id ?? null}
        onChange={onOption}
        columns={1}
        options={estimate.options.map((o) => ({
          value: o.id,
          title: <span className="text-lg">{o.name}</span>,
          description: o.description ?? undefined,
          featured: o.recommended,
          badge: o.recommended ? (
            <span className="inline-flex items-center gap-1">
              <Star aria-hidden className="size-3 fill-current" />
              {t('estimates.option.recommended')}
            </span>
          ) : undefined,
          aside: <MoneyText cents={o.pricing.totalCents} size="xl" strong />,
          children: <OptionLines option={o} />,
          disabled: o.lines.length === 0,
        }))}
      />

      {option ? (
        <section aria-labelledby="sign-breakdown" className="flex flex-col gap-3">
          <h2 id="sign-breakdown" className="font-display text-[1.375rem] font-normal">
            {t('estimates.sign.breakdown', { option: option.name })}
          </h2>
          <TotalsCard pricing={option.pricing} language={language} large />
        </section>
      ) : null}

      <section
        className="rounded-xl border border-border bg-surface-1/80 p-4 sm:p-5"
        aria-labelledby="sign-terms"
      >
        <h2
          id="sign-terms"
          className="flex items-center gap-2 font-display text-[1.25rem] font-normal"
        >
          <FileCheck2 aria-hidden className="size-5 text-primary" />
          {t('estimates.sign.termsTitle')}
        </h2>
        <ul className="mt-3 flex flex-col gap-2 text-[0.9375rem] text-muted">
          {(
            [
              'estimates.sign.term1',
              'estimates.sign.term2',
              'estimates.sign.term3',
              'estimates.sign.term4',
            ] as const
          ).map((key) => (
            <li key={key} className="flex gap-2">
              <Check aria-hidden className="mt-1 size-4 shrink-0 text-primary" strokeWidth={3} />
              {t(key)}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm font-semibold text-fg">
          {validUntil
            ? t('estimates.sign.validUntil', { date: f.date(validUntil, 'long') })
            : t('estimates.sign.validDays')}
        </p>
      </section>

      {empty.length && draft ? (
        <p
          role="alert"
          className="rounded-lg border border-warning/30 bg-warning/10 px-3.5 py-2.5 text-sm font-semibold text-fg"
        >
          {t('estimates.send.emptyOptions', { names: empty.map((o) => o.name).join(', ') })}
        </p>
      ) : null}
      {unpriced.length ? (
        <p
          role="alert"
          className="rounded-lg border border-warning/30 bg-warning/10 px-3.5 py-2.5 text-sm font-semibold text-fg"
        >
          {t('estimates.send.unpricedLines', {
            names: unpriced.map((l) => l.description).join(', '),
          })}
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-sm font-semibold text-danger"
        >
          {error}
        </p>
      ) : null}

      <div className={FOOTER}>
        <Button
          size="lg"
          fullWidth
          className="h-16 text-lg shadow-pop"
          onClick={proceed}
          disabled={
            !option ||
            option.lines.length === 0 ||
            unpriced.length > 0 ||
            (draft && empty.length > 0)
          }
          loading={send.isPending}
          iconLeft={<PenLine aria-hidden />}
        >
          {option
            ? t('estimates.sign.continue', { total: f.money(option.pricing.totalCents) })
            : t('estimates.sign.pickFirst')}
        </Button>
        {draft ? (
          <p className="mt-2 text-center text-caption text-subtle">
            {t('estimates.sign.finalizeNote')}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function usePadHeight(): number {
  const compute = () =>
    typeof window === 'undefined'
      ? 240
      : Math.round(Math.max(190, Math.min(340, window.innerHeight * 0.4)));
  const [height, setHeight] = useState(compute);
  useEffect(() => {
    const onResize = () => setHeight(compute());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return height;
}

function SignStep({
  estimate,
  option,
  onSigned,
}: {
  estimate: EstimateDto;
  option: EstimateOptionDto;
  onSigned: () => void;
}) {
  const t = useEstimatesT();
  const f = useFormatters();
  const sign = useSignEstimate(estimate.id);
  const pad = useRef<SignaturePadHandle>(null);
  const [name, setName] = useState(
    estimate.customer.type === 'residential' ? estimate.customer.displayName : '',
  );
  const [signature, setSignature] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const height = usePadHeight();
  const nameOk = name.trim().length >= 2;

  const submit = () => {
    const png = pad.current?.toDataURL() ?? signature;
    if (!png || !nameOk) return;
    setError(null);
    haptic('tap');
    sign.mutate(
      { optionId: option.id, signerName: name.trim(), signaturePng: png },
      {
        onSuccess: () => {
          haptic('success');
          onSigned();
        },
        onError: (e) => {
          haptic('warning');
          setError(errorMessage(e, t('estimates.error.generic')));
        },
      },
    );
  };

  return (
    <div className="flex flex-1 flex-col gap-5 pt-4">
      <div>
        <p className="eyebrow text-accent">{t('estimates.sign.stepSign')}</p>
        <h1 id="sign-title" className="mt-2 font-display text-[1.875rem] leading-tight font-normal">
          {t('estimates.sign.signTitle')}
        </h1>
      </div>
      <div className="flex items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/8 px-4 py-3">
        <div className="min-w-0">
          <div className="text-caption font-semibold text-subtle">
            {t('estimates.sign.youChose')}
          </div>
          <div className="truncate text-lg font-bold">{option.name}</div>
        </div>
        <MoneyText cents={option.pricing.totalCents} size="xl" strong />
      </div>
      <Input
        label={t('estimates.sign.name')}
        value={name}
        onChange={(e) => setName(e.target.value)}
        autoComplete="name"
        maxLength={120}
        className="text-lg"
        error={name && !nameOk ? t('estimates.sign.nameShort') : undefined}
      />
      <p className="-mt-1 text-[0.9375rem] text-muted">
        {t('estimates.sign.consent', {
          option: option.name,
          total: f.money(option.pricing.totalCents),
        })}
      </p>
      <SignaturePad
        ref={pad}
        height={height}
        signerName={name.trim() || undefined}
        onChange={setSignature}
        label={t('estimates.sign.signature')}
      />
      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-sm font-semibold text-danger"
        >
          {error}
        </p>
      ) : null}
      <div className={FOOTER}>
        <Button
          size="lg"
          fullWidth
          className="h-16 text-lg shadow-pop"
          disabled={!signature || !nameOk}
          loading={sign.isPending}
          onClick={submit}
          iconLeft={<ShieldCheck aria-hidden />}
        >
          {t('estimates.sign.approve')}
        </Button>
      </div>
    </div>
  );
}

function DoneStep({
  estimate,
  onExit,
  exitTo,
}: {
  estimate: EstimateDto;
  onExit: () => void;
  exitTo: string;
}) {
  const t = useEstimatesT();
  const f = useFormatters();
  const option = useMemo(
    () => estimate.options.find((o) => o.approved) ?? null,
    [estimate.options],
  );
  const signature = estimate.signature;
  const backToJob = exitTo.startsWith('/field/jobs/');

  if (!signature) {
    return (
      <div className="grid flex-1 place-items-center py-20">
        <Spinner className="text-[2rem] text-primary" label={t('estimates.sign.sealing')} />
      </div>
    );
  }
  const item = {
    hidden: { opacity: 0, y: 14 },
    show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: EASE_OUT } },
  };
  return (
    <motion.div
      className="flex flex-1 flex-col items-center gap-6 pt-10 text-center"
      initial="hidden"
      animate="show"
      variants={{ show: { transition: { staggerChildren: 0.14, delayChildren: 0.1 } } }}
    >
      <motion.div
        variants={{
          hidden: { scale: 0.5, opacity: 0 },
          show: {
            scale: 1,
            opacity: 1,
            transition: { type: 'spring', stiffness: 300, damping: 16 },
          },
        }}
        className="relative grid size-28 place-items-center"
      >
        <motion.span
          aria-hidden
          className="absolute inset-0 rounded-full bg-success/20"
          initial={{ scale: 0.6, opacity: 0.9 }}
          animate={{ scale: 1.45, opacity: 0 }}
          transition={{ duration: 1.3, ease: 'easeOut', delay: 0.15 }}
        />
        <motion.span
          aria-hidden
          className="absolute inset-0 rounded-full border-2 border-success/50"
          initial={{ scale: 0.8, opacity: 0.8 }}
          animate={{ scale: 1.7, opacity: 0 }}
          transition={{ duration: 1.1, ease: 'easeOut', delay: 0.35 }}
        />
        <span className="grid size-28 place-items-center rounded-full bg-[linear-gradient(135deg,#6ee7b7,#10b981)] text-[#022c22] shadow-[0_18px_48px_-12px_rgb(16_185_129/0.6)]">
          <CircleCheckBig aria-hidden className="size-14" strokeWidth={2} />
        </span>
      </motion.div>
      <motion.div variants={item}>
        <h1 id="sign-title" className="font-display text-[2.25rem] leading-tight font-normal">
          {t('estimates.sign.doneTitle')}
        </h1>
        <p className="mt-2 text-lg text-muted">
          {t('estimates.sign.doneThanks', { name: signature.signerName })}
        </p>
      </motion.div>
      {option ? (
        <motion.div
          variants={item}
          className="w-full rounded-xl border border-border bg-surface-1/85 p-4 text-left"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-caption font-semibold text-subtle">
                {t('estimates.sign.approvedOption')}
              </div>
              <div className="truncate text-lg font-bold">{option.name}</div>
            </div>
            <MoneyText cents={option.pricing.totalCents} size="xl" strong />
          </div>
        </motion.div>
      ) : null}
      {/* The seal lands like a stamp: slightly large and tilted, then settles. */}
      <motion.div
        variants={{
          hidden: { opacity: 0, scale: 1.25, rotate: -5 },
          show: {
            opacity: 1,
            scale: 1,
            rotate: 0,
            transition: { type: 'spring', stiffness: 380, damping: 22 },
          },
        }}
        className="relative w-full rounded-xl border border-success/35 bg-success/8 p-4 text-left shadow-[0_0_0_1px_rgb(52_211_153/0.12),0_20px_50px_-24px_rgb(16_185_129/0.6)]"
      >
        <span
          aria-hidden
          className="pointer-events-none absolute -top-10 -right-10 size-32 rounded-full bg-success/15 blur-2xl"
        />
        <div className="relative flex items-center gap-2 font-bold text-success">
          <ShieldCheck aria-hidden className="size-5" />
          {t('estimates.sealed.title')}
        </div>
        <dl className="relative mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-subtle">{t('estimates.sign.signedBy')}</dt>
          <dd className="font-semibold">{signature.signerName}</dd>
          <dt className="text-subtle">{t('estimates.sign.signedAt')}</dt>
          <dd className="font-semibold">{f.dateTime(signature.signedAt)}</dd>
          <dt className="text-subtle">{t('estimates.sealed.hash')}</dt>
          <dd className="font-mono font-semibold" title={signature.snapshotSha256}>
            {shortHash(signature.snapshotSha256)}
          </dd>
        </dl>
        <p className="relative mt-3 text-caption text-muted">{t('estimates.sign.sealExplain')}</p>
      </motion.div>
      <motion.div variants={item} className="mt-auto w-full pt-2">
        <Button
          size="lg"
          fullWidth
          className="press-tilt h-16 text-lg"
          onClick={onExit}
          iconLeft={<ArrowLeft aria-hidden />}
        >
          {backToJob ? t('estimates.sign.backToJob') : t('estimates.sign.backToEstimate')}
        </Button>
        <p className="mt-2 text-caption text-subtle">{t('estimates.sign.handBack')}</p>
      </motion.div>
    </motion.div>
  );
}
