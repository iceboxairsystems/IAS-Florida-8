import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Ban, Copy, FileDown, Mail, MessageSquareText, Send, ThumbsDown } from 'lucide-react';
import type { EstimateDto } from '@ias/shared';
import { Button, Dialog, Sheet, Textarea, cn, useToast } from '@ias/ui';
import { errorMessage } from '../../../lib/errors';
import { usePdfOpener } from '../../../lib/signedUrls';
import {
  useDeclineEstimate,
  useDuplicateEstimate,
  useSendEstimate,
  useVoidEstimate,
} from '../api';
import { useEstimatesT } from '../i18n';
import { unpricedLines } from '../totals';

/** Confirm sending (or re-sending) the estimate to the customer by text and email. */
export function SendSheet({
  estimate,
  open,
  onClose,
  onSent,
}: {
  estimate: EstimateDto;
  open: boolean;
  onClose: () => void;
  onSent?: (estimate: EstimateDto) => void;
}) {
  const t = useEstimatesT();
  const toast = useToast();
  const send = useSendEstimate(estimate.id);
  const resend = estimate.status === 'sent' || estimate.status === 'viewed';
  const empty = estimate.options.filter((o) => o.lines.length === 0);
  // "Quote on site" items still at $0: the customer must not receive (or sign) an unpriced job.
  const unpriced = estimate.options.flatMap((o) => unpricedLines(o).map((l) => `${o.name}: ${l.description}`));

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={resend ? t('estimates.send.resendTitle') : t('estimates.send.title')}
      description={t('estimates.send.description', { customer: estimate.customer.displayName })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('estimates.common.cancel')}
          </Button>
          <Button
            size="lg"
            iconLeft={<Send aria-hidden />}
            loading={send.isPending}
            disabled={empty.length > 0 || unpriced.length > 0}
            onClick={() =>
              send.mutate(undefined, {
                onSuccess: (next) => {
                  toast.success(
                    resend ? t('estimates.send.resent') : t('estimates.send.sent'),
                    t('estimates.send.sentHint', { customer: estimate.customer.displayName }),
                  );
                  onClose();
                  onSent?.(next);
                },
                onError: (e) =>
                  toast.error(
                    t('estimates.send.failed'),
                    errorMessage(e, t('estimates.error.generic')),
                  ),
              })
            }
          >
            {resend ? t('estimates.send.resendCta') : t('estimates.send.cta')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 pb-2">
        <div className="grid grid-cols-2 gap-2">
          <div className="flex items-center gap-2.5 rounded-lg border border-border bg-surface-2/60 px-3.5 py-3 text-sm font-semibold">
            <MessageSquareText aria-hidden className="size-5 text-primary" />
            {t('estimates.send.sms')}
          </div>
          <div className="flex items-center gap-2.5 rounded-lg border border-border bg-surface-2/60 px-3.5 py-3 text-sm font-semibold">
            <Mail aria-hidden className="size-5 text-primary" />
            {t('estimates.send.email')}
          </div>
        </div>
        <p className="text-sm text-muted">
          {t('estimates.send.explain', {
            language: t(`estimates.language.${estimate.customer.language}`),
          })}
        </p>
        {!resend ? <p className="text-sm text-muted">{t('estimates.send.locks')}</p> : null}
        {empty.length ? (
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
            {t('estimates.send.unpricedLines', { names: unpriced.join(', ') })}
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}

/** PDF, duplicate, decline and void. */
export function MoreSheet({
  estimate,
  open,
  onClose,
}: {
  estimate: EstimateDto;
  open: boolean;
  onClose: () => void;
}) {
  const t = useEstimatesT();
  const toast = useToast();
  const navigate = useNavigate();
  const duplicate = useDuplicateEstimate(estimate.id);
  const [reasonFor, setReasonFor] = useState<'void' | 'decline' | null>(null);
  const open_ = estimate.status === 'sent' || estimate.status === 'viewed';
  const canVoid = !estimate.locked && (estimate.status === 'draft' || open_);

  const row =
    'flex h-14 w-full items-center gap-3 rounded-lg px-3 text-left text-[0.9375rem] font-semibold transition-colors hover:bg-fg/6 [&_svg]:size-5';
  // PDF links are fetched while the sheet is open, so a tap opens them right away.
  const otherLanguage = estimate.customer.language === 'es' ? 'en' : 'es';
  const pdfs = {
    [estimate.customer.language]: usePdfOpener({ kind: 'estimate_pdf', id: estimate.id, lang: estimate.customer.language }, open),
    [otherLanguage]: usePdfOpener({ kind: 'estimate_pdf', id: estimate.id, lang: otherLanguage }, open),
  };
  const openPdf = (lang: 'en' | 'es') => {
    const opening = pdfs[lang]!.open();
    onClose();
    opening.catch((e: unknown) =>
      toast.error(t('estimates.more.failed'), errorMessage(e, t('estimates.error.generic'))),
    );
  };

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        title={t('estimates.more.title')}
        description={estimate.numberLabel}
        side="bottom"
      >
        <div className="flex flex-col pb-2">
          <button type="button" className={row} onClick={() => openPdf(estimate.customer.language)}>
            <FileDown aria-hidden className="text-primary" />
            {t('estimates.more.pdf', {
              language: t(`estimates.language.${estimate.customer.language}`),
            })}
          </button>
          <button
            type="button"
            className={row}
            onClick={() => openPdf(estimate.customer.language === 'es' ? 'en' : 'es')}
          >
            <FileDown aria-hidden className="text-subtle" />
            {t('estimates.more.pdf', {
              language: t(
                `estimates.language.${estimate.customer.language === 'es' ? 'en' : 'es'}`,
              ),
            })}
          </button>
          <button
            type="button"
            className={row}
            disabled={duplicate.isPending}
            onClick={() =>
              duplicate.mutate(undefined, {
                onSuccess: (copy) => {
                  onClose();
                  toast.success(t('estimates.more.duplicated', { number: copy.numberLabel }));
                  navigate(`/estimates/${copy.id}`);
                },
                onError: (e) =>
                  toast.error(
                    t('estimates.more.failed'),
                    errorMessage(e, t('estimates.error.generic')),
                  ),
              })
            }
          >
            <Copy aria-hidden className="text-primary" />
            {t('estimates.more.duplicate')}
          </button>
          {open_ ? (
            <button type="button" className={row} onClick={() => setReasonFor('decline')}>
              <ThumbsDown aria-hidden className="text-warning" />
              {t('estimates.more.decline')}
            </button>
          ) : null}
          {canVoid ? (
            <button
              type="button"
              className={cn(row, 'text-danger')}
              onClick={() => setReasonFor('void')}
            >
              <Ban aria-hidden />
              {t('estimates.more.void')}
            </button>
          ) : null}
        </div>
      </Sheet>
      <ReasonDialog
        estimate={estimate}
        kind={reasonFor}
        onClose={() => setReasonFor(null)}
        onDone={() => {
          setReasonFor(null);
          onClose();
        }}
      />
    </>
  );
}

function ReasonDialog({
  estimate,
  kind,
  onClose,
  onDone,
}: {
  estimate: EstimateDto;
  kind: 'void' | 'decline' | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useEstimatesT();
  const toast = useToast();
  const voidIt = useVoidEstimate(estimate.id);
  const decline = useDeclineEstimate(estimate.id);
  const [reason, setReason] = useState('');
  const mutation = kind === 'void' ? voidIt : decline;
  useEffect(() => {
    if (kind) setReason('');
  }, [kind]);

  return (
    <Dialog
      open={kind !== null}
      onClose={onClose}
      role="alertdialog"
      title={kind === 'void' ? t('estimates.more.voidTitle') : t('estimates.more.declineTitle')}
      description={kind === 'void' ? t('estimates.more.voidBody') : t('estimates.more.declineBody')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('estimates.common.cancel')}
          </Button>
          <Button
            variant="danger"
            loading={mutation.isPending}
            onClick={() =>
              mutation.mutate(reason.trim() || null, {
                onSuccess: () => {
                  toast.success(
                    kind === 'void' ? t('estimates.more.voided') : t('estimates.more.declined'),
                  );
                  onDone();
                },
                onError: (e) =>
                  toast.error(
                    t('estimates.more.failed'),
                    errorMessage(e, t('estimates.error.generic')),
                  ),
              })
            }
          >
            {kind === 'void' ? t('estimates.more.void') : t('estimates.more.decline')}
          </Button>
        </>
      }
    >
      <Textarea
        label={t('estimates.more.reason')}
        optional
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        rows={2}
        autoGrow
        maxLength={1000}
      />
    </Dialog>
  );
}
