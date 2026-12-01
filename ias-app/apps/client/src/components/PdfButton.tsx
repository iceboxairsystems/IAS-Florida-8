import { useState } from 'react';
import { FileDown } from 'lucide-react';
import { Button, buttonClasses, useI18n, useToast } from '@ias/ui';
import { api } from '../lib/api';
import { isNative } from '../lib/platform';
import { getSessionToken } from '../lib/session';
import { useAppT } from '../i18n';

/**
 * Opens a PDF from the API in the customer's language. Web: a plain link (the
 * session cookie goes along). Native app: fetched with the bearer token.
 */
export function PdfButton({ path }: { path: string }) {
  const t = useAppT();
  const { language } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const url = api.url(path, { lang: language });

  if (!isNative()) {
    return (
      <a href={url} target="_blank" rel="noreferrer" className={buttonClasses({ variant: 'outline' })}>
        <FileDown aria-hidden />
        {t('common.downloadPdf')}
      </a>
    );
  }
  return (
    <Button
      variant="outline"
      loading={busy}
      iconLeft={<FileDown aria-hidden />}
      onClick={async () => {
        setBusy(true);
        try {
          const token = await getSessionToken();
          const response = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
          if (!response.ok) throw new Error(String(response.status));
          const blobUrl = URL.createObjectURL(await response.blob());
          window.open(blobUrl, '_blank');
          window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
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
