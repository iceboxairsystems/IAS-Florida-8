import { Receipt } from 'lucide-react';
import type { JobDetailDto } from '@ias/shared';
import { EmptyState, ErrorState, Skeleton } from '@ias/ui';
import { useInvoice } from '../../payments/api';
import { InvoicePanel } from '../../payments/InvoicePanel';
import { useJobInvoices } from '../api';
import { useFieldT } from '../i18n';

/** After completion: the invoice built automatically, with "Collect payment". */
export function InvoiceTab({
  job,
  invoiceId: knownId,
}: {
  job: JobDetailDto;
  invoiceId?: string | null;
}) {
  const t = useFieldT();
  const completed = job.status === 'completed';
  const list = useJobInvoices(job.id, completed && !knownId);
  const invoiceId = knownId ?? list.data?.items.find((i) => i.status !== 'void')?.id ?? null;
  const invoice = useInvoice(invoiceId, completed);

  if (!completed) {
    return (
      <EmptyState
        icon={<Receipt aria-hidden />}
        title={t('field.invoice.notYet')}
        description={t('field.invoice.notYetHint')}
      />
    );
  }
  if ((!knownId && list.isPending) || (invoiceId && invoice.isPending)) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-48 rounded-xl" />
      </div>
    );
  }
  if (list.isError || invoice.isError) {
    return (
      <ErrorState
        onRetry={() => {
          void list.refetch();
          void invoice.refetch();
        }}
      />
    );
  }
  if (!invoiceId || !invoice.data) {
    return (
      <EmptyState
        icon={<Receipt aria-hidden />}
        title={t('field.invoice.none')}
        description={t('field.invoice.noneHint')}
      />
    );
  }
  return <InvoicePanel invoice={invoice.data} onPaid={() => void invoice.refetch()} />;
}
