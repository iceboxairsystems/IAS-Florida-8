import { Link } from 'react-router';
import { History, Landmark, Receipt, Snowflake, Wallet } from 'lucide-react';
import type { PaymentDto } from '@ias/shared';
import { EmptyState, LoadMore, MoneyText, StatusPill, useFormatters, useI18n } from '@ias/ui';
import { usePayments } from '../../api/billing';
import { IconTile } from '../../components/IconTile';
import { Rise, Stagger } from '../../components/motion/Reveal';
import { Page } from '../../components/Page';
import { CardSkeletons, LoadError } from '../../components/QueryState';
import { paymentMethodLabel } from '../../lib/billing';
import { useAppT } from '../../i18n';

export function PaymentHistoryScreen() {
  const t = useAppT();
  const query = usePayments();
  return (
    <Page title={t('history.title')} subtitle={t('history.subtitle')} backTo="/billing" backLabel={t('billing.title')} width="narrow">
      {query.isPending ? (
        <CardSkeletons count={4} itemClassName="h-16" />
      ) : query.isError ? (
        <LoadError error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />
      ) : query.items.length === 0 ? (
        <EmptyState icon={History} title={t('history.empty.title')} description={t('history.empty.body')} />
      ) : (
        <>
          <Stagger as="ul" stagger={0.05} className="surface-lift flex flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface-1">
            {query.items.map((payment) => (
              <PaymentRow key={payment.id} payment={payment} />
            ))}
          </Stagger>
          {query.hasNextPage ? <LoadMore hasMore onLoadMore={() => void query.fetchNextPage()} loading={query.isFetchingNextPage} /> : null}
        </>
      )}
    </Page>
  );
}

function PaymentRow({ payment }: { payment: PaymentDto }) {
  const t = useAppT();
  const f = useFormatters();
  const { language } = useI18n();
  const icon = payment.membershipId ? <Snowflake aria-hidden /> : payment.method === 'us_bank_account' ? <Landmark aria-hidden /> : payment.method === 'card' ? <Wallet aria-hidden /> : <Receipt aria-hidden />;
  const title = payment.membershipId ? t('history.membership') : payment.invoiceNumber ? `INV-${payment.invoiceNumber}` : paymentMethodLabel({ type: payment.method, brand: payment.methodBrand, last4: payment.methodLast4 }, language);
  const content = (
    <>
      <IconTile tone={payment.membershipId ? 'ice' : 'slate'} size="sm">
        {icon}
      </IconTile>
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-[0.9375rem] leading-snug font-semibold text-fg">{title}</span>
        <span className="line-clamp-2 text-caption text-muted">
          {f.date(payment.receivedAt ?? payment.createdAt, 'medium')} · {t(`history.channel.${payment.channel}`)}
          {payment.status === 'failed' && payment.failureMessage ? ` · ${payment.failureMessage}` : ''}
        </span>
        {payment.refundedCents > 0 ? (
          <span className="block text-caption text-violet">{t('history.refunded', { amount: f.money(payment.refundedCents) })}</span>
        ) : null}
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1">
        <MoneyText cents={payment.amountCents} strong tone={payment.status === 'failed' || payment.status === 'canceled' ? 'muted' : 'default'} />
        <StatusPill kind="payment" status={payment.status} size="sm" />
      </span>
    </>
  );
  return (
    <Rise as="li">
      {payment.invoiceId ? (
        <Link to={`/invoices/${payment.invoiceId}`} className="flex min-h-16 items-center gap-3 px-4 py-3 transition-colors hover:bg-fg/4 active:bg-fg/7">
          {content}
        </Link>
      ) : (
        <div className="flex min-h-16 items-center gap-3 px-4 py-3">{content}</div>
      )}
    </Rise>
  );
}
