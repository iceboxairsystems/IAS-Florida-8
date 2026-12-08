import { useEffect } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { motion } from 'motion/react';
import { CircleX, Hourglass } from 'lucide-react';
import { Card, Spinner, buttonClasses, useFormatters } from '@ias/ui';
import { useInvoice, useRefreshBilling } from '../../api/billing';
import { DrawnCheck } from '../../components/motion/DrawnCheck';
import { Page } from '../../components/Page';
import { haptic } from '../../lib/haptics';
import { SPRING } from '../../lib/motion';
import { useAppT } from '../../i18n';

/**
 * Where a payment ends, with or without a trip to the bank's page: Stripe adds
 * `redirect_status` (succeeded | processing | failed | requires_payment_method).
 */
export function PaymentResultScreen() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const t = useAppT();
  const f = useFormatters();
  const refresh = useRefreshBilling();
  const status = params.get('redirect_status');
  const outcome = status === 'succeeded' ? 'success' : status === 'processing' ? 'processing' : 'failed';
  // The webhook may land a moment later: keep the bill fresh for a little while.
  const invoice = useInvoice(id, { poll: outcome === 'success' });
  const amount = Number(params.get('amount')) || invoice.data?.amountPaidCents || 0;

  useEffect(() => {
    refresh(id);
  }, [id, refresh]);
  useEffect(() => {
    if (outcome === 'success') haptic('success');
    else if (outcome === 'failed') haptic('warning');
  }, [outcome]);

  const look = {
    success: { icon: null, ring: '', title: t('result.success.title'), body: t('result.success.body', { amount: f.money(amount) }) },
    processing: { icon: Hourglass, ring: 'bg-primary/12 text-primary border-primary/35', title: t('result.processing.title'), body: t('result.processing.body') },
    failed: { icon: CircleX, ring: 'bg-danger/12 text-danger border-danger/35', title: t('result.failed.title'), body: t('result.failed.body') },
  }[outcome];
  const Icon = look.icon;

  return (
    <Page title={t('pay.title')} eyebrow={invoice.data?.numberLabel} width="narrow">
      <Card variant="glass" padding="lg" className={outcome === 'success' ? 'surface-lift aura-mint text-center' : 'surface-lift text-center'}>
        {Icon ? (
          <motion.span
            initial={{ scale: 0.6, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={SPRING.stamp}
            className={`mx-auto grid size-24 place-items-center rounded-full border ${look.ring}`}
          >
            <Icon aria-hidden className="size-11" strokeWidth={1.5} />
          </motion.span>
        ) : (
          <DrawnCheck size={96} className="mx-auto text-success" />
        )}
        <h2 role="status" className="mt-5 font-display text-title font-normal text-fg">
          {look.title}
        </h2>
        <p className="mx-auto mt-2 max-w-md text-[0.9375rem] text-muted">{look.body}</p>
        {outcome === 'success' && invoice.data && invoice.data.status !== 'paid' ? (
          <p className="mt-3 inline-flex items-center gap-2 text-caption text-subtle">
            <Spinner /> {t('result.checking')}
          </p>
        ) : null}
        <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
          {outcome === 'failed' ? (
            <Link to={`/invoices/${id}/pay`} className={buttonClasses({})}>
              {t('result.tryAgain')}
            </Link>
          ) : null}
          <Link to={`/invoices/${id}`} className={buttonClasses({ variant: outcome === 'failed' ? 'outline' : 'primary' })}>
            {t('result.viewBill')}
          </Link>
          {outcome !== 'failed' ? (
            <Link to="/" className={buttonClasses({ variant: 'outline' })}>
              {t('common.goHome')}
            </Link>
          ) : null}
        </div>
      </Card>
    </Page>
  );
}
