import { useState } from 'react';
import { Check, Copy, Download, Printer, ShieldAlert } from 'lucide-react';
import { Button, useToast } from '@ias/ui';
import { formatRecoveryCode, recoveryCodesFile } from '../auth/logic';
import { useAppT } from '../i18n';

/** Shows freshly generated recovery codes once, with copy / download / print. */
export function RecoveryCodesList({ codes, account }: { codes: string[]; account: string }) {
  const t = useAppT();
  const toast = useToast();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(codes.map(formatRecoveryCode).join('\n'));
      setCopied(true);
      toast.success(t('common.copied'));
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error(t('common.errorRetry'));
    }
  };

  const download = () => {
    const blob = new Blob([recoveryCodesFile(codes.map(formatRecoveryCode), account, new Date())], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ias-team-recovery-codes.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="grid gap-4">
      <div className="flex items-start gap-2.5 rounded-md border border-warning/30 bg-warning/10 px-3.5 py-3 text-sm text-warning">
        <ShieldAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>{t('auth.recoveryWarning')}</span>
      </div>
      <ol
        aria-label={t('auth.recoveryTitle')}
        className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-surface-2/60 p-3 font-mono text-[0.95rem] tracking-wide sm:p-4"
      >
        {codes.map((code, i) => (
          <li key={code} className="flex items-center gap-2 rounded-sm px-2 py-1.5 tabular-nums">
            <span className="w-5 text-right text-micro text-subtle">{i + 1}</span>
            <span className="select-all">{formatRecoveryCode(code)}</span>
          </li>
        ))}
      </ol>
      <div className="no-print flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" onClick={copy} iconLeft={copied ? <Check aria-hidden /> : <Copy aria-hidden />}>
          {t('auth.copyAll')}
        </Button>
        <Button variant="secondary" size="sm" onClick={download} iconLeft={<Download aria-hidden />}>
          {t('auth.downloadTxt')}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => window.print()} iconLeft={<Printer aria-hidden />}>
          {t('common.print')}
        </Button>
      </div>
    </div>
  );
}
