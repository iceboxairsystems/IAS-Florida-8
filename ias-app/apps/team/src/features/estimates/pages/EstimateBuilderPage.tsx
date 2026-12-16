import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { MessageSquarePlus, MoreHorizontal, PenLine, Plus, Send, Star } from 'lucide-react';
import type { EstimateDto } from '@ias/shared';
import {
  Button,
  Card,
  ErrorState,
  IconButton,
  Input,
  MoneyText,
  PageHeader,
  Skeleton,
  StatusPill,
  Textarea,
  buttonClasses,
  cn,
  createTranslator,
  useFormatters,
  useIsDesktop,
  useToast,
} from '@ias/ui';
import { useIsMutating } from '@tanstack/react-query';
import { errorMessage, isNotFound } from '../../../lib/errors';
import { AnimatedNumber, EASE_OUT } from '../../../lib/motion';
import { PRESET_OPTION_NAMES } from '../components/CreateEstimateSheet';
import { nextOptionName } from '../optionNames';
import { MoreSheet, SendSheet } from '../components/EstimateDialogs';
import { OptionEditor } from '../components/OptionEditor';
import { SealedCard } from '../components/SealedCard';
import { useAddOption, useEstimate, useIsOwner, useIsTechnician, useUpdateEstimate } from '../api';
import { STICKY_BAR_CLASS, useStickyBarSpace } from '../../field/stickyBar';
import { estimateDictionaries, useEstimatesT } from '../i18n';
import { defaultOptionId } from '../totals';
import { usePageTitle } from '../../../lib/title';

/** Where "back" goes: the screen we came from, else the list. Only same-app paths are accepted. */
export function safeFrom(from: string | null): string | null {
  return from && from.startsWith('/') && !from.startsWith('//') ? from : null;
}

export function EstimateBuilderPage() {
  const { id = '' } = useParams();
  const t = useEstimatesT();
  const query = useEstimate(id);
  usePageTitle(query.data ? `${query.data.numberLabel} ${query.data.title}` : t('estimates.title'));
  if (query.isPending) {
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
        <Skeleton className="h-6 w-32 rounded-md" />
        <Skeleton className="h-10 w-2/3 rounded-md" />
        <Skeleton className="h-16 rounded-xl" />
        <Skeleton className="h-96 rounded-xl" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <ErrorState
        title={isNotFound(query.error) ? t('estimates.notFound') : undefined}
        onRetry={isNotFound(query.error) ? undefined : () => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  }
  return <Builder estimate={query.data} />;
}

function Builder({ estimate }: { estimate: EstimateDto }) {
  const t = useEstimatesT();
  const f = useFormatters();
  const toast = useToast();
  const navigate = useNavigate();
  const desktop = useIsDesktop();
  const [params] = useSearchParams();
  const from = safeFrom(params.get('from'));
  const isOwner = useIsOwner();
  const isTechnician = useIsTechnician();
  const updating = useIsMutating({ predicate: (m) => m.state.status === 'pending' }) > 0;
  const editable = estimate.status === 'draft' && !estimate.locked;
  const signable =
    !estimate.locked &&
    (estimate.status === 'draft' || estimate.status === 'sent' || estimate.status === 'viewed');
  const [selected, setSelected] = useState<string | null>(() => defaultOptionId(estimate.options));
  const [sendOpen, setSendOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [title, setTitle] = useState(estimate.title);
  const [message, setMessage] = useState(estimate.message ?? '');
  const [showMessage, setShowMessage] = useState(Boolean(estimate.message));
  const updateEstimate = useUpdateEstimate(estimate.id);
  useStickyBarSpace(signable && !desktop);
  const addOption = useAddOption(estimate.id);

  useEffect(() => {
    if (!estimate.options.some((o) => o.id === selected))
      setSelected(defaultOptionId(estimate.options));
  }, [estimate.options, selected]);
  useEffect(() => setTitle(estimate.title), [estimate.title]);
  useEffect(() => setMessage(estimate.message ?? ''), [estimate.message]);

  const option = estimate.options.find((o) => o.id === selected) ?? estimate.options[0];
  const approved = estimate.options.find((o) => o.approved);
  const back =
    from ??
    (estimate.jobId
      ? isTechnician
        ? `/field/jobs/${estimate.jobId}?tab=estimate`
        : `/jobs/${estimate.jobId}`
      : '/estimates');
  const signHref = `/estimates/${estimate.id}/sign${from ? `?from=${encodeURIComponent(from)}` : ''}`;

  const saveField = (input: { title?: string; message?: string | null }) =>
    updateEstimate.mutate(input, {
      onError: (e) =>
        toast.error(
          t('estimates.builder.saveFailed'),
          errorMessage(e, t('estimates.error.generic')),
        ),
    });

  const newOption = () => {
    const name = nextOptionName(
      estimate.options.map((o) => o.name),
      PRESET_OPTION_NAMES[estimate.customer.language],
      // In the customer's language, like the preset names and the API's "Option 1".
      (n) => createTranslator(estimate.customer.language, estimateDictionaries)('estimates.option.defaultName', { n }),
    );
    addOption.mutate(
      { name },
      {
        onSuccess: (next) => {
          const created = next.options.find((o) => !estimate.options.some((p) => p.id === o.id));
          if (created) setSelected(created.id);
        },
        onError: (e) =>
          toast.error(
            t('estimates.option.saveFailed'),
            errorMessage(e, t('estimates.error.generic')),
          ),
      },
    );
  };

  const headerActions = (
    <>
      {estimate.status === 'draft' || estimate.status === 'sent' || estimate.status === 'viewed' ? (
        <Button variant="outline" iconLeft={<Send aria-hidden />} onClick={() => setSendOpen(true)}>
          {estimate.status === 'draft'
            ? t('estimates.send.short')
            : t('estimates.send.resendShort')}
        </Button>
      ) : null}
      <IconButton
        label={t('estimates.more.title')}
        icon={<MoreHorizontal aria-hidden />}
        variant="outline"
        onClick={() => setMoreOpen(true)}
      />
      {signable && desktop ? (
        <Link to={signHref} className={buttonClasses({ variant: 'primary' })}>
          <PenLine aria-hidden />
          {t('estimates.sign.cta')}
        </Link>
      ) : null}
    </>
  );

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col">
      <PageHeader
        back={{
          href: back,
          label: from
            ? t('estimates.back')
            : estimate.jobId && estimate.jobNumber
              ? `J-${estimate.jobNumber}`
              : t('estimates.title'),
        }}
        eyebrow={`${estimate.numberLabel}${estimate.jobNumber ? ` · J-${estimate.jobNumber}` : ''}`}
        title={estimate.title}
        meta={<StatusPill kind="estimate" status={estimate.status} />}
        subtitle={`${estimate.customer.displayName} · ${estimate.property.line1}, ${estimate.property.city}`}
        actions={headerActions}
      />

      {estimate.signature ? (
        <SealedCard signature={estimate.signature} optionName={approved?.name} className="mb-5" />
      ) : null}
      {estimate.status === 'declined' ||
      estimate.status === 'void' ||
      estimate.status === 'expired' ? (
        <Card padding="sm" className="mb-5 border-warning/30 bg-warning/8 text-sm">
          <strong className="text-fg">{t(`estimates.closed.${estimate.status}`)}</strong>
          {estimate.declineReason ? (
            <span className="text-muted"> · {estimate.declineReason}</span>
          ) : null}
        </Card>
      ) : null}
      {estimate.status === 'sent' || estimate.status === 'viewed' ? (
        <p className="mb-4 rounded-lg border border-primary/25 bg-primary/8 px-3.5 py-2.5 text-sm text-fg">
          {t('estimates.builder.lockedSent')}
          {estimate.validUntil
            ? ` ${t('estimates.builder.validUntil', { date: f.date(estimate.validUntil, 'medium') })}`
            : ''}
        </p>
      ) : null}

      {editable ? (
        <Card padding="md" className="mb-5 grid gap-4 sm:grid-cols-2">
          <Input
            label={t('estimates.builder.title')}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            onBlur={() => {
              const next = title.trim();
              if (!next) setTitle(estimate.title);
              else if (next !== estimate.title) saveField({ title: next });
            }}
            maxLength={200}
            className="font-semibold"
          />
          {showMessage ? (
            <Textarea
              label={t('estimates.builder.message')}
              hint={t('estimates.builder.messageHint')}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              onBlur={() =>
                message.trim() !== (estimate.message ?? '') &&
                saveField({ message: message.trim() || null })
              }
              optional
              rows={2}
              autoGrow
              maxLength={4000}
              autoFocus={!estimate.message}
            />
          ) : (
            <Button
              variant="ghost"
              iconLeft={<MessageSquarePlus aria-hidden />}
              onClick={() => setShowMessage(true)}
              className="self-end justify-self-start"
            >
              {t('estimates.builder.addMessage')}
            </Button>
          )}
        </Card>
      ) : estimate.message ? (
        <p className="mb-5 rounded-xl border border-border bg-surface-1 px-4 py-3 text-[0.9375rem] whitespace-pre-line text-muted">
          {estimate.message}
        </p>
      ) : null}

      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="font-display text-heading">{t('estimates.builder.options')}</h2>
        <span className="text-caption text-subtle">
          {t('estimates.builder.optionsHint', {
            language: t(`estimates.language.${estimate.customer.language}`),
          })}
        </span>
      </div>
      <div
        role="tablist"
        aria-label={t('estimates.builder.options')}
        className="scrollbar-none -mx-4 mb-4 flex snap-x gap-2.5 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0"
      >
        <AnimatePresence initial={false}>
          {estimate.options.map((o) => {
            const active = o.id === option?.id;
            return (
              <motion.button
                key={o.id}
                layout="position"
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.16 } }}
                transition={{ duration: 0.24, ease: EASE_OUT }}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelected(o.id)}
                className={cn(
                  'relative flex min-w-[9.5rem] shrink-0 snap-start flex-col items-start gap-1 rounded-xl border px-4 py-3 text-left transition-[border-color,background-color,box-shadow] duration-200',
                  active
                    ? 'border-primary bg-primary/8 shadow-glow-ice'
                    : 'border-border bg-surface-1 hover:border-primary/45',
                  o.approved && 'border-success',
                )}
              >
                <span className="flex w-full items-center justify-between gap-2">
                  <span
                    className={cn('truncate text-sm font-bold', active ? 'text-primary' : 'text-fg')}
                  >
                    {o.name}
                  </span>
                  {o.recommended ? (
                    <Star
                      aria-label={t('estimates.option.recommended')}
                      className="size-4 shrink-0 fill-accent text-accent"
                    />
                  ) : null}
                </span>
                <AnimatedNumber
                  value={o.pricing.totalCents}
                  fromZero={false}
                  duration={0.6}
                  format={(v) => f.money(Math.round(v))}
                  className="text-lg font-bold text-fg"
                />
                <span className="text-caption text-subtle">
                  {o.approved
                    ? t('estimates.option.approved')
                    : t(
                        o.lines.length === 1 ? 'estimates.option.itemsOne' : 'estimates.option.items',
                        { count: o.lines.length },
                      )}
                </span>
              </motion.button>
            );
          })}
        </AnimatePresence>
        {editable && estimate.options.length < 6 ? (
          <motion.button
            layout="position"
            type="button"
            onClick={newOption}
            disabled={addOption.isPending}
            className="flex min-w-[8rem] shrink-0 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-border-strong/60 px-4 py-3 text-sm font-semibold text-muted transition-colors hover:border-primary hover:text-primary disabled:opacity-50"
          >
            <Plus aria-hidden className="size-5" />
            {t('estimates.option.add')}
          </motion.button>
        ) : null}
      </div>

      {option ? (
        <OptionEditor
          key={option.id}
          estimate={estimate}
          option={option}
          editable={editable}
          showCosts={isOwner}
          updating={updating}
          onSelect={setSelected}
        />
      ) : null}

      {signable && !desktop ? (
        <div className={cn(STICKY_BAR_CLASS, 'mt-4')}>
          <div className="glass-strong flex items-center gap-3 rounded-pill border border-border p-1.5 pl-5 shadow-pop">
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-caption text-subtle">{option?.name}</div>
              {option ? <MoneyText cents={option.pricing.totalCents} size="lg" strong /> : null}
            </div>
            <Button
              size="lg"
              className="h-14"
              iconLeft={<PenLine aria-hidden />}
              onClick={() => navigate(signHref)}
            >
              {t('estimates.sign.cta')}
            </Button>
          </div>
        </div>
      ) : null}

      <SendSheet estimate={estimate} open={sendOpen} onClose={() => setSendOpen(false)} />
      <MoreSheet estimate={estimate} open={moreOpen} onClose={() => setMoreOpen(false)} />
    </div>
  );
}
