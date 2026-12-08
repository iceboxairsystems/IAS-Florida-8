import { useNavigate } from 'react-router';
import { BellRing, CircleDollarSign, FileText, History, Inbox, Mail, MessageSquareText, Receipt, Smartphone, Snowflake, Wrench } from 'lucide-react';
import {
  Badge,
  Card,
  CardHeader,
  DataTable,
  EmptyState,
  ErrorState,
  LoadMore,
  MoneyText,
  Skeleton,
  StatusPill,
  Timeline,
  useFormatters,
  type DataTableColumn,
  type TimelineItem,
} from '@ias/ui';
import { NOTIFICATION_KEY_LABELS, type CustomerHistoryEntryDto, type InvoiceSummaryDto, type NotificationStatus } from '@ias/shared';
import { useCustomerHistory, useCustomerMessages } from '../../api/customers';
import { useInvoiceList } from '../../api/invoices';
import { useAppT, useLocalized } from '../../i18n';

/** Everything that happened with the customer, newest first. */
export function CustomerHistory({ customerId, compact = false }: { customerId: string; compact?: boolean }) {
  const t = useAppT();
  const f = useFormatters();
  const navigate = useNavigate();
  const history = useCustomerHistory(customerId);
  const entries = compact ? history.items.slice(0, 6) : history.items;

  const toItem = (e: CustomerHistoryEntryDto): TimelineItem => {
    switch (e.kind) {
      case 'job':
        return {
          id: e.id,
          icon: Wrench,
          tone: e.status === 'completed' ? 'success' : e.status === 'canceled' ? 'neutral' : 'primary',
          title: (
            <button type="button" className="-my-2.5 py-2.5 text-left hover:underline" onClick={() => navigate(`/jobs/${e.id}`)}>
              J-{e.number} · {e.summary}
            </button>
          ),
          description: <StatusPill kind="job" status={e.status} size="sm" />,
          time: e.at,
        };
      case 'estimate':
        return {
          id: e.id,
          icon: FileText,
          tone: 'violet',
          title: (
            <button type="button" className="-my-2.5 py-2.5 text-left hover:underline" onClick={() => navigate(`/estimates/${e.id}`)}>
              E-{e.number} · {e.title}
            </button>
          ),
          description: <StatusPill kind="estimate" status={e.status} size="sm" />,
          time: e.at,
        };
      case 'invoice':
        return {
          id: e.id,
          icon: Receipt,
          tone: e.status === 'paid' ? 'success' : 'accent',
          title: (
            <button type="button" className="-my-2.5 py-2.5 text-left hover:underline" onClick={() => navigate(`/invoices/${e.id}`)}>
              INV-{e.number} · {f.money(e.totalCents)}
            </button>
          ),
          description: <StatusPill kind="invoice" status={e.status} size="sm" />,
          time: e.at,
        };
      case 'payment':
        return {
          id: e.id,
          icon: CircleDollarSign,
          tone: e.status === 'succeeded' ? 'success' : e.status === 'failed' ? 'danger' : 'neutral',
          title: `${t('customers.history.payment')} · ${f.money(e.amountCents)} · ${t(`payment.method.${e.method}`)}`,
          description: (
            <span className="inline-flex items-center gap-2">
              <StatusPill kind="payment" status={e.status} size="sm" />
              {e.invoiceNumber ? <span className="text-caption">INV-{e.invoiceNumber}</span> : null}
            </span>
          ),
          time: e.at,
        };
      case 'membership':
        return {
          id: e.id,
          icon: Snowflake,
          tone: 'info',
          title: (
            <button type="button" className="-my-2.5 py-2.5 text-left hover:underline" onClick={() => navigate(`/memberships/${e.id}`)}>
              {t(`membership.${e.plan}`)} · {f.money(e.priceCents)}
            </button>
          ),
          description: <StatusPill kind="membership" status={e.status} size="sm" />,
          time: e.at,
        };
      default:
        return {
          id: e.id,
          icon: Inbox,
          tone: 'accent',
          title: `${t('customers.history.request')} · ${t(`request.kind.${e.requestKind}`)}`,
          description: (
            <span className="flex flex-col gap-1">
              <span className="line-clamp-2">{e.description}</span>
              <StatusPill kind="serviceRequest" status={e.status} size="sm" />
            </span>
          ),
          time: e.at,
        };
    }
  };

  return (
    <Card padding="lg">
      <CardHeader title={t('customers.historyTitle')} />
      {history.isError && !history.data ? (
        <ErrorState size="sm" onRetry={() => void history.refetch()} />
      ) : history.isLoading ? (
        <div className="grid gap-4">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : entries.length ? (
        <>
          <Timeline items={entries.map(toItem)} />
          {!compact ? (
            <LoadMore className="mt-4" hasMore={Boolean(history.hasNextPage)} loading={history.isFetchingNextPage} onLoadMore={() => void history.fetchNextPage()} />
          ) : null}
        </>
      ) : (
        <EmptyState size="sm" icon={History} title={t('customers.noHistory')} />
      )}
    </Card>
  );
}

export function CustomerInvoices({ customerId }: { customerId: string }) {
  const t = useAppT();
  const f = useFormatters();
  const navigate = useNavigate();
  const list = useInvoiceList({ customerId });
  const columns: DataTableColumn<InvoiceSummaryDto>[] = [
    { id: 'number', header: t('invoices.col.number'), mobile: 'title', sortValue: (r) => r.number, cell: (r) => <span className="font-semibold">{r.numberLabel}</span> },
    {
      id: 'date',
      header: t('common.date'),
      mobile: 'subtitle',
      sortValue: (r) => new Date(r.issuedAt ?? r.createdAt),
      cell: (r) => f.date(r.issuedAt ?? r.createdAt, 'medium'),
    },
    { id: 'status', header: t('common.status'), mobile: 'meta', cell: (r) => <StatusPill kind="invoice" status={r.status} size="sm" /> },
    { id: 'total', header: t('common.total'), align: 'right', sortValue: (r) => r.totalCents, cell: (r) => <MoneyText cents={r.totalCents} /> },
    {
      id: 'balance',
      header: t('common.balance'),
      align: 'right',
      sortValue: (r) => r.balanceCents,
      cell: (r) => <MoneyText cents={r.balanceCents} strong tone={r.balanceCents > 0 ? 'accent' : 'muted'} />,
    },
  ];
  return (
    <section aria-labelledby="customer-invoices" className="min-w-0">
      <h2 id="customer-invoices" className="mb-3 font-display text-heading font-normal">
        {t('nav.invoices')}
      </h2>
      <DataTable
        caption={t('nav.invoices')}
        columns={columns}
        rows={list.items}
        getRowKey={(r) => r.id}
        onRowClick={(r) => navigate(`/invoices/${r.id}`)}
        loading={list.isLoading}
        defaultSort={{ columnId: 'date', direction: 'desc' }}
        empty={<EmptyState size="sm" icon={Receipt} title={t('invoices.empty')} />}
      />
      {list.items.length > 0 ? (
        <LoadMore className="mt-3" hasMore={Boolean(list.hasNextPage)} loading={list.isFetchingNextPage} onLoadMore={() => void list.fetchNextPage()} />
      ) : null}
    </section>
  );
}

const STATUS_TONE: Record<NotificationStatus, 'success' | 'primary' | 'danger' | 'neutral' | 'warning'> = {
  sent: 'success',
  queued: 'primary',
  sending: 'primary',
  failed: 'danger',
  skipped: 'neutral',
};

export function CustomerMessages({ customerId }: { customerId: string }) {
  const t = useAppT();
  const f = useFormatters();
  const L = useLocalized();
  const messages = useCustomerMessages(customerId);
  return (
    <Card padding="none">
      <div className="p-5 pb-3">
        <CardHeader className="mb-0" title={t('customers.messagesTitle')} description={t('customers.messagesHint')} />
      </div>
      {messages.isError && !messages.data ? (
        <div className="p-5">
          <ErrorState size="sm" onRetry={() => void messages.refetch()} />
        </div>
      ) : messages.isLoading ? (
        <div className="grid gap-3 p-5">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
      ) : messages.items.length ? (
        <>
          <ul className="divide-y divide-border">
            {messages.items.map((m) => (
              <li key={m.id} className="flex gap-3 px-5 py-4">
                <span className="grid size-10 shrink-0 place-items-center rounded-[12px] bg-primary/12 text-primary">
                  {m.channel === 'sms' ? <MessageSquareText aria-hidden className="size-5" /> : m.channel === 'email' ? <Mail aria-hidden className="size-5" /> : <Smartphone aria-hidden className="size-5" />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">{L(NOTIFICATION_KEY_LABELS[m.key])}</span>
                    <span className="text-caption text-subtle tabular-nums">{f.dateTime(m.sentAt ?? m.createdAt)}</span>
                  </div>
                  <div className="text-caption text-subtle">
                    {t(`channel.${m.channel}`)} · {m.destination} · {m.language.toUpperCase()}
                  </div>
                  {m.subject ? <div className="mt-1 text-sm font-medium">{m.subject}</div> : null}
                  <p className="mt-0.5 line-clamp-3 text-sm whitespace-pre-line text-muted">{m.body}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <Badge size="sm" tone={STATUS_TONE[m.status]}>
                      {t(`message.status.${m.status}`)}
                    </Badge>
                    {m.skipReason ? <span className="text-caption text-subtle">{m.skipReason}</span> : null}
                    {m.lastError ? <span className="text-caption text-danger">{m.lastError}</span> : null}
                  </div>
                </div>
              </li>
            ))}
          </ul>
          <div className="p-4">
            <LoadMore hasMore={Boolean(messages.hasNextPage)} loading={messages.isFetchingNextPage} onLoadMore={() => void messages.fetchNextPage()} />
          </div>
        </>
      ) : (
        <div className="px-5 pb-5">
          <EmptyState size="sm" icon={BellRing} title={t('customers.noMessages')} />
        </div>
      )}
    </Card>
  );
}

