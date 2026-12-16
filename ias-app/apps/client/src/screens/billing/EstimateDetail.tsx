import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { BadgeCheck, CalendarClock, Check, MessageSquareQuote, PenLine, Sparkles, UserLock, X } from 'lucide-react';
import type { EstimateDto, EstimateOptionDto } from '@ias/shared';
import { Badge, Button, Card, Dialog, LogoMark, MoneyText, Skeleton, StatusPill, Textarea, addressToString, buttonClasses, cn, useFormatters, useNow, useToast } from '@ias/ui';
import { useDeclineEstimate, useEstimate } from '../../api/estimates';
import { AnimatedMoney } from '../../components/motion/AnimatedMoney';
import { Rise, Stagger } from '../../components/motion/Reveal';
import { SealStamp } from '../../components/motion/SealStamp';
import { Page, Section } from '../../components/Page';
import { LineList, TotalsList, WaivedRules, isWaivedRule, optionLines } from '../../components/PriceBreakdown';
import { LoadError, useErrorMessage } from '../../components/QueryState';
import { PdfButton } from '../../components/PdfButton';
import { daysUntil, estimateAwaitsDecision, memberSavingsCents } from '../../lib/billing';
import { COMPANY, telHref } from '../../lib/config';
import { SPRING, useReduceMotion } from '../../lib/motion';
import { useAppT } from '../../i18n';

export function EstimateDetailScreen() {
  const { id } = useParams();
  const t = useAppT();
  const query = useEstimate(id);
  const back = { backTo: '/billing?tab=estimates', backLabel: t('billing.title') };

  if (query.isPending) {
    return (
      <Page {...back} title={<Skeleton className="h-9 w-72" />} documentTitle={t('billing.tab.estimates')} width="wide">
        <div className="grid gap-4 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-96 rounded-xl" />
          ))}
        </div>
      </Page>
    );
  }
  if (query.isError) {
    return (
      <Page {...back} title={t('billing.tab.estimates')}>
        <LoadError error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} missingTitle={t('estimate.notFound')} />
      </Page>
    );
  }
  return <EstimateView estimate={query.data} />;
}

function EstimateView({ estimate }: { estimate: EstimateDto }) {
  const t = useAppT();
  const f = useFormatters();
  const now = useNow();
  const navigate = useNavigate();
  const awaiting = estimateAwaitsDecision(estimate, now);
  const selectable = awaiting && estimate.canSign;
  const options = [...estimate.options].sort((a, b) => a.sortOrder - b.sortOrder);
  const initial = options.length === 1 ? options[0]!.id : (options.find((o) => o.recommended)?.id ?? null);
  const [selected, setSelected] = useState<string | null>(selectable ? initial : null);
  const [declining, setDeclining] = useState(false);
  const [pickError, setPickError] = useState(false);
  const days = estimate.validUntil ? daysUntil(estimate.validUntil, now) : null;
  const chosen = options.find((o) => o.id === selected) ?? null;

  useEffect(() => setPickError(false), [selected]);

  const approve = () => {
    if (!selected) {
      setPickError(true);
      return;
    }
    navigate(`/estimates/${estimate.id}/sign?option=${selected}`);
  };

  // Waivers that apply to every option are explained once, above the options.
  const sharedWaivers = options.length
    ? options[0]!.pricing.appliedRules
        .filter((r) => isWaivedRule(r.code))
        .filter((r) => options.every((o) => o.pricing.appliedRules.some((x) => x.code === r.code)))
    : [];
  const sharedCodes = sharedWaivers.map((r) => r.code);

  const cols = options.length >= 3 ? 'lg:grid-cols-3' : options.length === 2 ? 'md:grid-cols-2' : '';

  return (
    <Page
      backTo="/billing?tab=estimates"
      backLabel={t('billing.title')}
      eyebrow={estimate.numberLabel}
      title={estimate.title}
      meta={<StatusPill kind="estimate" status={estimate.status} />}
      subtitle={t('estimate.for', { address: addressToString(estimate.property) })}
      width="wide"
      actions={
        <PdfButton kind="estimate" id={estimate.id} />
      }
    >
      <Stagger stagger={0.08} className="flex flex-col gap-8">
        {/* Status banner */}
        {estimate.signature ? (
          <Rise>
            <SealedCard estimate={estimate} />
          </Rise>
        ) : estimate.status === 'declined' ? (
          <Rise>
            <Banner tone="neutral" icon={<X aria-hidden />}>
              {t('estimate.declined', { date: f.date(estimate.declinedAt ?? estimate.updatedAt, 'medium') })}
              {estimate.declineReason ? ` ${t('estimate.declinedReason', { reason: estimate.declineReason })}` : ''}
            </Banner>
          </Rise>
        ) : estimate.status === 'expired' || (!awaiting && estimate.status !== 'void' && estimate.status !== 'approved') ? (
          <Rise>
            <Banner tone="warning" icon={<CalendarClock aria-hidden />}>
              {t('estimate.expired')}{' '}
              <a href={telHref()} className="font-semibold text-primary underline-offset-2 hover:underline">
                {f.phone(COMPANY.phone)}
              </a>
            </Banner>
          </Rise>
        ) : estimate.status === 'void' ? (
          <Rise>
            <Banner tone="neutral" icon={<X aria-hidden />}>
              {t('estimate.void')}
            </Banner>
          </Rise>
        ) : (
          <Rise className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
            {estimate.validUntil ? (
              <span className="inline-flex items-center gap-2 text-muted">
                <CalendarClock aria-hidden className="size-4 shrink-0 text-primary" />
                {t('estimate.validUntil', { date: f.date(estimate.validUntil, 'medium') })}
              </span>
            ) : null}
            {estimate.validUntil && days !== null ? (
              <Badge tone={days <= 3 ? 'warning' : 'primary'} size="sm">
                {days <= 1 ? t('estimate.lastDay') : t('estimate.daysLeft', { days })}
              </Badge>
            ) : null}
            {options.length > 1 ? <Badge size="sm">{t('estimate.optionsCount', { count: options.length })}</Badge> : null}
          </Rise>
        )}

        {awaiting && !estimate.canSign ? (
          <Rise>
            <Banner tone="info" icon={<UserLock aria-hidden />} title={t('estimate.cantSign.title')}>
              {t('estimate.cantSign.body')}
            </Banner>
          </Rise>
        ) : null}

        {estimate.message ? (
          <Rise>
            <Card variant="glass" padding="lg" className="surface-lift">
              <div className="flex gap-3.5">
                <LogoMark size={40} />
                <div className="min-w-0">
                  <h2 className="flex items-center gap-1.5 text-caption font-semibold tracking-wide text-subtle uppercase">
                    <MessageSquareQuote aria-hidden className="size-4" />
                    {t('estimate.message')}
                  </h2>
                  <p className="mt-1.5 text-[0.9375rem] leading-relaxed whitespace-pre-line text-fg">{estimate.message}</p>
                </div>
              </div>
            </Card>
          </Rise>
        ) : null}

        <Rise>
          <Section title={selectable && options.length > 1 ? t('estimate.options') : t('estimate.includes')} id="options">
            {sharedWaivers.length && options.length > 1 ? <WaivedRules rules={sharedWaivers} when="quote" /> : null}
            <fieldset className="min-w-0">
              <legend className="visually-hidden">{selectable && options.length > 1 ? t('estimate.options') : t('estimate.includes')}</legend>
              <Stagger stagger={0.09} delay={0.1} className={cn('grid grid-cols-1 items-start gap-4', cols)}>
                {options.map((option) => (
                  <OptionCard
                    key={option.id}
                    option={option}
                    name={`estimate-${estimate.id}`}
                    selectable={selectable}
                    selected={selected === option.id}
                    approved={option.approved || estimate.approvedOptionId === option.id}
                    dimmed={Boolean(estimate.approvedOptionId) && estimate.approvedOptionId !== option.id}
                    explained={options.length > 1 ? sharedCodes : []}
                    onSelect={() => setSelected(option.id)}
                  />
                ))}
              </Stagger>
            </fieldset>
          </Section>
        </Rise>

        {selectable ? (
          <>
            <Rise className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
              <p className="text-sm text-muted">{t('estimate.declineHint')}</p>
              <Button variant="ghost" onClick={() => setDeclining(true)} iconLeft={<X aria-hidden />}>
                {t('estimate.decline')}
              </Button>
            </Rise>
            <div className="sticky bottom-[calc(var(--ias-bottom-offset,0px)+0.75rem)] z-20 lg:static">
              <div className="glass-strong flex items-center justify-between gap-3 rounded-2xl border border-border p-2 pl-4 shadow-pop lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none lg:backdrop-blur-none">
                <div className="min-w-0 flex-1">
                  {chosen ? (
                    <>
                      <p className="truncate text-caption font-semibold text-muted">{chosen.name}</p>
                      <AnimatedMoney cents={chosen.pricing.totalCents} size="lg" strong duration={0.5} />
                    </>
                  ) : (
                    <p className={cn('text-sm', pickError ? 'font-semibold text-danger' : 'text-muted')} role={pickError ? 'alert' : undefined}>
                      {t('estimate.pickFirst')}
                    </p>
                  )}
                </div>
                <Button size="lg" onClick={approve} iconLeft={<PenLine aria-hidden />} className="shrink-0">
                  {t('estimate.approve')}
                </Button>
              </div>
            </div>
          </>
        ) : null}
      </Stagger>
      <DeclineDialog estimateId={estimate.id} open={declining} onClose={() => setDeclining(false)} />
    </Page>
  );
}

function OptionCard({
  option,
  name,
  selectable,
  selected,
  approved,
  dimmed,
  explained,
  onSelect,
}: {
  option: EstimateOptionDto;
  explained: string[];
  name: string;
  selectable: boolean;
  selected: boolean;
  approved: boolean;
  dimmed: boolean;
  onSelect: () => void;
}) {
  const t = useAppT();
  const f = useFormatters();
  const reduce = useReduceMotion();
  const savings = memberSavingsCents(option.pricing);
  const highlighted = selected || approved;

  const body = (
    <>
      {option.recommended ? (
        <span className="absolute -top-3 left-5 inline-flex items-center gap-1 rounded-full bg-sunset px-2.5 py-1 text-[0.6875rem] font-bold tracking-wide text-on-sunset uppercase shadow-glow-sunset">
          <Sparkles aria-hidden className="size-3" />
          {t('estimate.recommended')}
        </span>
      ) : null}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-display text-[1.375rem] leading-tight font-normal text-fg">{option.name}</h3>
          {option.description ? <p className="mt-1 text-sm leading-relaxed text-muted">{option.description}</p> : null}
        </div>
        {selectable ? (
          <span
            aria-hidden
            className={cn(
              'relative mt-1 grid size-6 shrink-0 place-items-center rounded-full border-2 transition-colors duration-200',
              selected ? 'border-primary bg-primary text-primary-fg shadow-[0_0_0_4px_rgb(125_211_252/0.18)]' : 'border-border-strong text-transparent',
            )}
          >
            <AnimatePresence initial={false}>
              {selected ? (
                <motion.span
                  key="check"
                  initial={reduce ? false : { scale: 0.4, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.4, opacity: 0, transition: { duration: 0.12 } }}
                  transition={SPRING.snappy}
                  className="grid place-items-center"
                >
                  <Check className="size-3.5" strokeWidth={3.2} />
                </motion.span>
              ) : null}
            </AnimatePresence>
          </span>
        ) : approved ? (
          <Badge tone="success" icon={BadgeCheck}>
            {t('estimate.chosen')}
          </Badge>
        ) : null}
      </div>

      <div className="mt-4 flex flex-wrap items-end justify-between gap-2">
        <MoneyText cents={option.pricing.totalCents} size="display" />
        {savings > 0 ? (
          <Badge tone="success" size="sm">
            {t('estimate.youSave', { amount: f.money(savings) })}
          </Badge>
        ) : null}
      </div>

      <LineList lines={optionLines(option)} rules={option.pricing.appliedRules} when="quote" className="mt-4 border-t border-border" />
      <WaivedRules rules={option.pricing.appliedRules} when="quote" exclude={explained} className="mt-3" />
      <TotalsList totals={option.pricing} className="mt-4 rounded-lg bg-fg/[0.035] p-3.5" />
    </>
  );

  const shell = cn(
    'surface-lift relative flex flex-col rounded-2xl border bg-surface-1 p-5 pt-6 text-left transition-[border-color,box-shadow,opacity] duration-200 ease-out-expo',
    highlighted ? 'border-primary shadow-glow-ice' : option.recommended ? 'border-accent/45' : 'border-border',
    dimmed && 'opacity-60',
  );

  if (!selectable) {
    return (
      <Rise as="article" className={shell}>
        {body}
      </Rise>
    );
  }
  return (
    <Rise className={cn('flex min-w-0', selected && 'relative z-[1]')}>
      <motion.label
        animate={reduce ? undefined : { y: selected ? -6 : 0, scale: selected ? 1.012 : 1 }}
        whileHover={reduce ? undefined : { y: selected ? -7 : -2 }}
        whileTap={reduce ? undefined : { scale: 0.99 }}
        transition={SPRING.lift}
        className={cn(
          shell,
          'w-full cursor-pointer hover:border-primary/60',
          'has-[:focus-visible]:outline-[length:var(--ias-focus-width)] has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus has-[:focus-visible]:outline-solid',
        )}
      >
        <input type="radio" name={name} value={option.id} checked={selected} onChange={onSelect} className="visually-hidden" aria-label={`${option.name}, ${f.money(option.pricing.totalCents)}`} />
        {body}
      </motion.label>
    </Rise>
  );
}

function SealedCard({ estimate }: { estimate: EstimateDto }) {
  const t = useAppT();
  const f = useFormatters();
  const sig = estimate.signature!;
  return (
    <Card variant="glass" padding="lg" className="surface-lift aura-mint overflow-hidden">
      <span aria-hidden className="pointer-events-none absolute -top-24 -right-16 size-64 rounded-full bg-success/14 blur-3xl" />
      <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center">
        <SealStamp size={64} animate={false} className="shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="font-display text-[1.375rem] font-normal text-fg">{t('sealed.title')}</p>
          <p className="text-sm text-muted">
            {t('sealed.signedBy', { name: sig.signerName })} · {f.dateTime(sig.signedAt)} ·{' '}
            {sig.signedVia === 'client_app' ? t('sealed.via') : t('sealed.viaTech')}
          </p>
          {sig.sealVerified ? <p className="mt-1 text-caption text-success">{t('sealed.verified')}</p> : null}
        </div>
        <div className="shrink-0 rounded-lg border border-border bg-surface-2/70 px-3 py-2 font-mono text-[0.6875rem] text-subtle" title={sig.snapshotSha256}>
          {t('sealed.seal')} {sig.snapshotSha256.slice(0, 12)}…
        </div>
      </div>
    </Card>
  );
}

function Banner({ tone, icon, title, children }: { tone: 'neutral' | 'warning' | 'info'; icon: ReactNode; title?: string; children: ReactNode }) {
  const tones = {
    neutral: 'border-border bg-surface-2/70 text-muted [&_.ico]:text-subtle',
    warning: 'border-warning/35 bg-warning/10 text-fg [&_.ico]:text-warning',
    info: 'border-info/35 bg-info/10 text-fg [&_.ico]:text-info',
  };
  return (
    <div role="note" className={cn('flex gap-3 rounded-xl border p-4 text-sm leading-relaxed', tones[tone])}>
      <span className="ico mt-0.5 shrink-0 [&_svg]:size-5">{icon}</span>
      <div className="min-w-0">
        {title ? <p className="mb-0.5 font-semibold text-fg">{title}</p> : null}
        {children}
      </div>
    </div>
  );
}

function DeclineDialog({ estimateId, open, onClose }: { estimateId: string; open: boolean; onClose: () => void }) {
  const t = useAppT();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const decline = useDeclineEstimate(estimateId);
  const [reason, setReason] = useState('');
  return (
    <Dialog
      open={open}
      onClose={decline.isPending ? () => {} : onClose}
      title={t('estimate.decline.title')}
      description={t('estimate.decline.body')}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={decline.isPending}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="danger"
            loading={decline.isPending}
            onClick={async () => {
              try {
                await decline.mutateAsync(reason);
                toast.success(t('estimate.decline.done'));
                onClose();
              } catch (error) {
                toast.error(errorMessage(error));
              }
            }}
          >
            {t('estimate.decline.confirm')}
          </Button>
        </>
      }
    >
      <Textarea label={t('estimate.decline.reason')} value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={1000} />
    </Dialog>
  );
}

export function EstimateLink({ id }: { id: string }) {
  const t = useAppT();
  return (
    <Link to={`/estimates/${id}`} className={buttonClasses({ variant: 'outline' })}>
      {t('sealed.backToEstimate')}
    </Link>
  );
}
