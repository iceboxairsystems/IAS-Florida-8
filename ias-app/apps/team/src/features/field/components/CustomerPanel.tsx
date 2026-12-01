import {
  Building2,
  Home,
  KeyRound,
  Languages,
  MessageSquareText,
  Navigation,
  NotebookPen,
  Phone,
  Snowflake,
} from 'lucide-react';
import type { JobDetailDto } from '@ias/shared';
import { AddressLink, Avatar, Badge, Card, cn, mapsUrl } from '@ias/ui';
import { useFieldT } from '../i18n';

/** Who and where: customer with call/text, language, membership, address with directions and access notes. */
export function CustomerPanel({ job, className }: { job: JobDetailDto; className?: string }) {
  const t = useFieldT();
  const { customer, property, membership } = job;
  const memberActive =
    membership && (membership.status === 'active' || membership.status === 'past_due');
  const tile =
    'flex h-[4.25rem] flex-col items-center justify-center gap-1 rounded-lg border border-border-strong/60 bg-surface-1 px-1 text-[0.8125rem] font-bold text-fg transition-colors hover:border-primary/60 active:scale-[0.97] [&_svg]:size-5.5';

  return (
    <div className={cn('flex flex-col gap-3', className)}>
      <Card variant="glass" padding="md">
        <div className="flex items-center gap-3">
          <Avatar name={customer.displayName} size="lg" colorSeed={customer.id} />
          <div className="min-w-0">
            <div className="text-[1.0625rem] leading-snug font-bold text-fg">
              {customer.displayName}
            </div>
            <div className="flex flex-wrap gap-1.5 pt-1.5">
              <Badge
                size="sm"
                icon={
                  customer.type === 'commercial' ? <Building2 aria-hidden /> : <Home aria-hidden />
                }
              >
                {t(`field.customer.${customer.type}`)}
              </Badge>
              <Badge
                size="sm"
                tone={customer.language === 'es' ? 'accent' : 'neutral'}
                icon={<Languages aria-hidden />}
              >
                {t(`field.customer.speaks.${customer.language}`)}
              </Badge>
              {memberActive ? (
                <Badge
                  size="sm"
                  tone={membership.plan === 'glacier' ? 'warning' : 'primary'}
                  icon={<Snowflake aria-hidden />}
                >
                  {t(`membership.${membership.plan}`)}
                  {membership.status === 'past_due' ? ` · ${t('status.membership.past_due')}` : ''}
                </Badge>
              ) : null}
            </div>
          </div>
        </div>

        <div className="mt-4 flex items-start justify-between gap-3 border-t border-border pt-4">
          <AddressLink address={property} multiline className="text-[0.9375rem]" />
          {property.label ? <Badge size="sm">{property.label}</Badge> : null}
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2">
          {customer.phone ? (
            <>
              <a
                href={`tel:${customer.phone}`}
                className={tile}
                aria-label={t('field.customer.callAria', { name: customer.displayName })}
              >
                <Phone aria-hidden />
                {t('field.action.call')}
              </a>
              <a
                href={`sms:${customer.phone}`}
                className={tile}
                aria-label={t('field.customer.textAria', { name: customer.displayName })}
              >
                <MessageSquareText aria-hidden />
                {t('field.action.text')}
              </a>
            </>
          ) : (
            <p className="col-span-2 self-center text-sm text-subtle">
              {t('field.customer.noPhone')}
            </p>
          )}
          <a
            href={mapsUrl(property, 'auto', true)}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(tile, 'border-primary/35 bg-primary/12 text-primary')}
          >
            <Navigation aria-hidden />
            {t('field.action.directions')}
          </a>
        </div>
      </Card>

      {property.accessNotes ? (
        <Card padding="sm" className="flex gap-3 border-warning/35 bg-warning/10">
          <KeyRound aria-hidden className="mt-0.5 size-5 shrink-0 text-warning" />
          <div className="text-sm">
            <div className="font-bold text-fg">{t('field.customer.accessNotes')}</div>
            <p className="mt-0.5 whitespace-pre-line text-muted">{property.accessNotes}</p>
          </div>
        </Card>
      ) : null}

      {job.description || job.internalNotes ? (
        <Card padding="sm" className="flex flex-col gap-3">
          {job.description ? (
            <div className="text-sm">
              <div className="font-bold text-fg">{t('field.job.description')}</div>
              <p className="mt-0.5 whitespace-pre-line text-muted">{job.description}</p>
            </div>
          ) : null}
          {job.internalNotes ? (
            <div className="flex gap-2.5 text-sm">
              <NotebookPen aria-hidden className="mt-0.5 size-4 shrink-0 text-info" />
              <div>
                <div className="font-bold text-fg">{t('field.job.officeNotes')}</div>
                <p className="mt-0.5 whitespace-pre-line text-muted">{job.internalNotes}</p>
              </div>
            </div>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}
