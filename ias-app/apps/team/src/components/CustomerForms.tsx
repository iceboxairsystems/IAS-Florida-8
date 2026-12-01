/**
 * Form pieces shared by "new customer", the customer page dialogs and sign-up approval.
 */
import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Checkbox, Input, Select, Switch, Textarea } from '@ias/ui';
import { COUNTIES, STAFF_SMS_CONSENT_SOURCES, type County, type DuplicateMatchDto } from '@ias/shared';
import { findDuplicates } from '../api/customers';
import type { FieldErrors } from '../lib/errors';
import { useAppT } from '../i18n';
import { LinkButton } from './LinkButton';

export interface AddressValue {
  label: string;
  line1: string;
  line2: string;
  city: string;
  state: string;
  zip: string;
  county: County | '';
  accessNotes: string;
  isBilling: boolean;
}

export const EMPTY_ADDRESS: AddressValue = {
  label: '',
  line1: '',
  line2: '',
  city: '',
  state: 'FL',
  zip: '',
  county: '',
  accessNotes: '',
  isBilling: true,
};

/** Address value → API body (empty county is guessed from the ZIP by the API). */
export function addressInput(a: AddressValue) {
  return {
    label: a.label,
    line1: a.line1,
    line2: a.line2,
    city: a.city,
    state: a.state || 'FL',
    zip: a.zip,
    ...(a.county ? { county: a.county } : {}),
    accessNotes: a.accessNotes,
    isBilling: a.isBilling,
  };
}

export function AddressFields({
  value,
  onChange,
  errors = {},
  prefix = '',
  showBilling = true,
}: {
  value: AddressValue;
  onChange: (value: AddressValue) => void;
  errors?: FieldErrors;
  prefix?: string;
  showBilling?: boolean;
}) {
  const t = useAppT();
  const set = <K extends keyof AddressValue>(key: K, v: AddressValue[K]) => onChange({ ...value, [key]: v });
  const err = (key: string) => errors[`${prefix}${key}`];
  return (
    <div className="grid gap-4">
      <Input
        label={t('customers.street')}
        autoComplete="address-line1"
        value={value.line1}
        onChange={(e) => set('line1', e.target.value)}
        error={err('line1')}
        required
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label={t('customers.unit')} autoComplete="address-line2" value={value.line2} onChange={(e) => set('line2', e.target.value)} optional />
        <Input label={t('customers.addressLabel')} placeholder={t('customers.addressLabelPh')} value={value.label} onChange={(e) => set('label', e.target.value)} optional />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_5.5rem_7.5rem] gap-3">
        <Input label={t('customers.city')} autoComplete="address-level2" value={value.city} onChange={(e) => set('city', e.target.value)} error={err('city')} required />
        <Input
          label={t('customers.state')}
          autoComplete="address-level1"
          maxLength={2}
          value={value.state}
          onChange={(e) => set('state', e.target.value.toUpperCase())}
          error={err('state')}
        />
        <Input
          label={t('customers.zip')}
          autoComplete="postal-code"
          inputMode="numeric"
          value={value.zip}
          onChange={(e) => set('zip', e.target.value)}
          error={err('zip')}
          required
        />
      </div>
      <Select
        label={t('customers.county')}
        hint={t('customers.countyHint')}
        value={value.county}
        onChange={(e) => set('county', e.target.value as County | '')}
        options={[{ value: '', label: t('customers.countyAuto') }, ...COUNTIES.map((c) => ({ value: c, label: t(`county.${c}`) }))]}
      />
      <Textarea
        label={t('customers.accessNotes')}
        hint={t('customers.accessNotesHint')}
        value={value.accessNotes}
        onChange={(e) => set('accessNotes', e.target.value)}
        rows={2}
        autoGrow
        optional
      />
      {showBilling ? <Checkbox label={t('customers.isBilling')} checked={value.isBilling} onChange={(e) => set('isBilling', e.target.checked)} /> : null}
    </div>
  );
}

/** SMS consent switch + where it was given (required by the API whenever consent changes). */
export function SmsConsentFields({
  consent,
  source,
  onConsent,
  onSource,
  disabled,
}: {
  consent: boolean;
  source: string;
  onConsent: (value: boolean) => void;
  onSource: (value: string) => void;
  disabled?: boolean;
}) {
  const t = useAppT();
  return (
    <div className="grid gap-3 rounded-lg border border-border p-4">
      <Switch label={t('customers.smsConsent')} description={t('customers.smsConsentHint')} checked={consent} onCheckedChange={onConsent} disabled={disabled} />
      {consent ? (
        <Select
          label={t('customers.smsSource')}
          value={source}
          onChange={(e) => onSource(e.target.value)}
          options={STAFF_SMS_CONSENT_SOURCES.map((s) => ({ value: s, label: t(`consent.${s}`) }))}
        />
      ) : null}
    </div>
  );
}

/** Warns, as the office types, when the phone or email already belongs to a customer. */
export function DuplicateWarning({ phone, email, excludeId }: { phone: string; email: string; excludeId?: string }) {
  const t = useAppT();
  const [matches, setMatches] = useState<DuplicateMatchDto[]>([]);
  useEffect(() => {
    const digits = phone.replace(/\D/g, '');
    const query: { phone?: string; email?: string; excludeId?: string } = {};
    if (digits.length >= 10) query.phone = phone;
    if (/^\S+@\S+\.\S+$/.test(email)) query.email = email;
    if (!query.phone && !query.email) {
      setMatches([]);
      return;
    }
    if (excludeId) query.excludeId = excludeId;
    const timer = window.setTimeout(() => {
      findDuplicates(query)
        .then(setMatches)
        .catch(() => setMatches([]));
    }, 400);
    return () => window.clearTimeout(timer);
  }, [phone, email, excludeId]);
  if (!matches.length) return null;
  return (
    <div role="status" className="rounded-md border border-warning/35 bg-warning/10 px-4 py-3 text-sm text-warning">
      <div className="mb-1.5 flex items-center gap-2 font-semibold">
        <AlertTriangle aria-hidden className="size-4" />
        {t('customers.duplicateTitle')}
      </div>
      <ul className="grid gap-1.5">
        {matches.slice(0, 3).map((m) => (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {m.displayName} · {m.matchedOn.map((x) => t(`registrations.match.${x}`)).join(', ')}
            </span>
            <LinkButton to={`/customers/${m.id}`} size="sm" variant="ghost">
              {t('common.open')}
            </LinkButton>
          </li>
        ))}
      </ul>
    </div>
  );
}
