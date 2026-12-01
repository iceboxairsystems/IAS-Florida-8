import { useState } from 'react';
import { FileDown } from 'lucide-react';
import { Button, useI18n, useToast } from '@ias/ui';
import { openSignedFile } from '../lib/signedUrls';
import { useAppT } from '../i18n';

/**
 * Opens an estimate or invoice PDF in the customer's language through a
 * short-lived signed link: a new tab on the web, the phone's browser in the
 * iPhone/Android app (where a plain link can't carry the session).
 */
export function PdfButton({ kind, id }: { kind: 'estimate' | 'invoice'; id: string }) {
  const t = useAppT();
  const { language } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  return (
    <Button
      variant="outline"
      loading={busy}
      iconLeft={<FileDown aria-hidden />}
      onClick={async () => {
        setBusy(true);
        try {
          await openSignedFile({ kind: kind === 'estimate' ? 'estimate_pdf' : 'invoice_pdf', id, lang: language });
        } catch {
          toast.error(t('common.error.body'));
        } finally {
          setBusy(false);
        }
      }}
    >
      {t('common.downloadPdf')}
    </Button>
  );
}
