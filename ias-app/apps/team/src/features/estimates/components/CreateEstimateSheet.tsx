import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { FilePlus2, Layers } from 'lucide-react';
import type { CustomerListItemDto, Language } from '@ias/shared';
import {
  Button,
  Combobox,
  Input,
  Select,
  Sheet,
  Switch,
  Textarea,
  useI18n,
  useToast,
} from '@ias/ui';
import { apiFieldErrors, errorMessage, type FieldErrors } from '../../../lib/errors';
import { searchCustomers, useCreateEstimate, useCustomerProperties } from '../api';
import { useEstimatesT } from '../i18n';

/** Good / better / best names in the customer's language (they read them when choosing). */
export const PRESET_OPTION_NAMES: Record<Language, [string, string, string]> = {
  en: ['Good', 'Better', 'Best'],
  es: ['Básica', 'Recomendada', 'Premium'],
};

export interface CreateEstimateSheetProps {
  open: boolean;
  onClose: () => void;
  /** From a job: customer and address come from the job. */
  job?: { id: string; summary: string; customerLanguage: Language; displayNumber: string } | null;
  /** Where "back" goes from the new estimate (e.g. the job screen). */
  returnTo?: string;
}

/** Start an estimate: title, optional message and (by default) three options to fill in. */
export function CreateEstimateSheet({ open, onClose, job, returnTo }: CreateEstimateSheetProps) {
  const t = useEstimatesT();
  const toast = useToast();
  const navigate = useNavigate();
  const { language: appLanguage } = useI18n();
  const create = useCreateEstimate();
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [tiers, setTiers] = useState(true);
  const [customer, setCustomer] = useState<CustomerListItemDto | null>(null);
  const [propertyId, setPropertyId] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const properties = useCustomerProperties(job ? null : (customer?.id ?? null));

  useEffect(() => {
    if (!open) return;
    setTitle(job?.summary ?? '');
    setMessage('');
    setTiers(true);
    setCustomer(null);
    setPropertyId('');
    setErrors({});
  }, [open, job]);

  useEffect(() => {
    const first = properties.data?.items.find((p) => !p.archivedAt) ?? properties.data?.items[0];
    if (first) setPropertyId(first.id);
  }, [properties.data]);

  const language: Language = job?.customerLanguage ?? customer?.language ?? appLanguage;

  const submit = () => {
    const next: FieldErrors = {};
    if (!title.trim()) next.title = t('estimates.create.titleRequired');
    if (!job && !customer) next.customerId = t('estimates.create.customerRequired');
    if (!job && customer && !propertyId) next.propertyId = t('estimates.create.propertyRequired');
    setErrors(next);
    if (Object.keys(next).length) return;
    const names = PRESET_OPTION_NAMES[language];
    create.mutate(
      {
        ...(job ? { jobId: job.id } : { customerId: customer!.id, propertyId }),
        title: title.trim(),
        message: message.trim() || null,
        ...(tiers ? { options: names.map((name, i) => ({ name, recommended: i === 1 })) } : {}),
      },
      {
        onSuccess: (estimate) => {
          onClose();
          navigate(
            `/estimates/${estimate.id}${returnTo ? `?from=${encodeURIComponent(returnTo)}` : ''}`,
          );
        },
        onError: (e) => {
          setErrors(apiFieldErrors(e));
          toast.error(t('estimates.create.failed'), errorMessage(e, t('estimates.error.generic')));
        },
      },
    );
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('estimates.create.title')}
      description={
        job
          ? t('estimates.create.forJob', { number: job.displayNumber })
          : t('estimates.create.description')
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('estimates.common.cancel')}
          </Button>
          <Button
            size="lg"
            onClick={submit}
            loading={create.isPending}
            iconLeft={<FilePlus2 aria-hidden />}
          >
            {t('estimates.create.submit')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 pb-2">
        {!job ? (
          <>
            <Combobox<CustomerListItemDto>
              label={t('estimates.create.customer')}
              value={customer}
              onChange={(c) => {
                setCustomer(c);
                setPropertyId('');
              }}
              loadOptions={(q, { signal }) => searchCustomers(q, signal)}
              minChars={1}
              getOptionKey={(c) => c.id}
              getOptionLabel={(c) => c.displayName}
              getOptionDescription={(c) =>
                [
                  c.primaryAddress ? `${c.primaryAddress.line1}, ${c.primaryAddress.city}` : null,
                  c.phone,
                ]
                  .filter(Boolean)
                  .join(' · ')
              }
              error={errors.customerId}
              placeholder={t('estimates.create.customerPlaceholder')}
            />
            {customer ? (
              <Select
                label={t('estimates.create.property')}
                value={propertyId}
                onChange={(e) => setPropertyId(e.target.value)}
                options={(properties.data?.items ?? [])
                  .filter((p) => !p.archivedAt)
                  .map((p) => ({
                    value: p.id,
                    label: [p.label, `${p.line1}, ${p.city}`].filter(Boolean).join(' · '),
                  }))}
                placeholder={
                  properties.isPending
                    ? t('estimates.common.loading')
                    : t('estimates.create.propertyPlaceholder')
                }
                error={errors.propertyId}
              />
            ) : null}
          </>
        ) : null}
        <Input
          label={t('estimates.create.name')}
          hint={t('estimates.create.nameHint')}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          error={errors.title}
          maxLength={200}
        />
        <Textarea
          label={t('estimates.builder.message')}
          hint={t('estimates.builder.messageHint')}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          optional
          rows={2}
          autoGrow
          maxLength={4000}
        />
        <div className="rounded-xl border border-border bg-surface-2/50 px-4 py-1">
          <Switch
            label={
              <span className="flex items-center gap-2">
                <Layers aria-hidden className="size-4 text-primary" />
                {t('estimates.create.tiers')}
              </span>
            }
            description={t('estimates.create.tiersHint', {
              names: PRESET_OPTION_NAMES[language].join(' · '),
            })}
            checked={tiers}
            onCheckedChange={setTiers}
          />
        </div>
      </div>
    </Sheet>
  );
}
