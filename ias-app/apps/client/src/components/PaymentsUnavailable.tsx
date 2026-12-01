import { CreditCard, Phone } from 'lucide-react';
import { Card, buttonClasses, useFormatters } from '@ias/ui';
import { COMPANY, telHref } from '../lib/config';
import { useAppT } from '../i18n';

/** 503 from the API: online payments aren't configured. A friendly way out. */
export function PaymentsUnavailable() {
  const t = useAppT();
  const f = useFormatters();
  return (
    <Card padding="lg" className="flex flex-col items-start gap-3" role="status">
      <span className="grid size-12 place-items-center rounded-2xl bg-warning/12 text-warning">
        <CreditCard aria-hidden className="size-6" />
      </span>
      <h2 className="font-display text-heading font-normal text-fg">{t('pay.unavailable.title')}</h2>
      <p className="text-[0.9375rem] leading-relaxed text-muted">{t('pay.unavailable.body', { phone: f.phone(COMPANY.phone) })}</p>
      <a href={telHref()} className={buttonClasses({ variant: 'secondary', className: 'tabular-nums' })}>
        <Phone aria-hidden />
        {t('common.callPhone', { phone: f.phone(COMPANY.phone) })}
      </a>
    </Card>
  );
}
