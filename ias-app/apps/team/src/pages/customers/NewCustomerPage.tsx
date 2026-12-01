import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Building2, Home, Plus, Trash2, UserRound } from 'lucide-react';
import {
  Button,
  Card,
  CardHeader,
  Checkbox,
  IconButton,
  Input,
  PageHeader,
  SegmentedControl,
  Select,
  Switch,
  Textarea,
  useToast,
} from '@ias/ui';
import { customerCreateSchema, type CustomerType, type Language } from '@ias/shared';
import { useCreateCustomer } from '../../api/customers';
import { AddressFields, DuplicateWarning, EMPTY_ADDRESS, SmsConsentFields, addressInput, type AddressValue } from '../../components/CustomerForms';
import { apiFieldErrors, errorMessage, zodFieldErrors, type FieldErrors } from '../../lib/errors';
import { usePageTitle } from '../../lib/title';
import { useBack } from '../../lib/useBack';
import { useAppT } from '../../i18n';

interface ContactDraft {
  key: number;
  name: string;
  role: string;
  phone: string;
  email: string;
  canApprove: boolean;
}

let contactKey = 0;

export function NewCustomerPage() {
  const t = useAppT();
  const toast = useToast();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  usePageTitle(t('customers.new'));
  const back = useBack('/customers', t('nav.customers'));
  const create = useCreateCustomer();

  const [type, setType] = useState<CustomerType>('residential');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [language, setLanguage] = useState<Language>('en');
  const [smsConsent, setSmsConsent] = useState(false);
  const [smsSource, setSmsSource] = useState('office_phone');
  const [emailOptOut, setEmailOptOut] = useState(false);
  const [internalNotes, setInternalNotes] = useState('');
  const [withAddress, setWithAddress] = useState(true);
  const [address, setAddress] = useState<AddressValue>(EMPTY_ADDRESS);
  const [contacts, setContacts] = useState<ContactDraft[]>([]);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  const updateContact = (key: number, patch: Partial<ContactDraft>) =>
    setContacts((list) => list.map((c) => (c.key === key ? { ...c, ...patch } : c)));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const input = {
      type,
      firstName,
      lastName,
      companyName,
      phone,
      email,
      language,
      smsConsent,
      smsConsentSource: smsSource,
      emailOptOut,
      internalNotes,
      ...(withAddress ? { property: addressInput(address) } : {}),
      contacts: contacts.map((c) => ({ name: c.name, role: c.role, phone: c.phone, email: c.email, canApprove: c.canApprove, language })),
    };
    const parsed = customerCreateSchema.safeParse(input);
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      setFormError(t('customers.fixErrors'));
      return;
    }
    setErrors({});
    try {
      const result = await create.mutateAsync(parsed.data);
      toast.success(t('customers.created', { name: result.customer.displayName }));
      if (result.possibleDuplicates.length)
        toast.warning(t('customers.duplicateTitle'), result.possibleDuplicates.map((d) => d.displayName).join(', '));
      if (params.get('then') === 'job') navigate(`/jobs/new?customer=${result.customer.id}`, { replace: true });
      else navigate(`/customers/${result.customer.id}`, { replace: true });
    } catch (err) {
      setErrors(apiFieldErrors(err));
      setFormError(errorMessage(err, t('common.errorRetry')));
    }
  };

  return (
    <>
      <PageHeader back={back} title={t('customers.new')} subtitle={t('customers.newSubtitle')} />
      <form onSubmit={submit} noValidate className="grid max-w-4xl gap-6">
        <Card padding="lg">
          <CardHeader
            title={t('customers.who')}
            action={
              <SegmentedControl
                aria-label={t('common.type')}
                size="sm"
                value={type}
                onChange={setType}
                options={[
                  { value: 'residential', label: t('common.residential'), icon: Home },
                  { value: 'commercial', label: t('common.commercial'), icon: Building2 },
                ]}
              />
            }
          />
          <div className="grid gap-4">
            {type === 'commercial' ? (
              <Input
                label={t('customers.companyName')}
                autoComplete="organization"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                error={errors.companyName}
                required
              />
            ) : null}
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label={type === 'commercial' ? t('customers.contactFirst') : t('customers.firstName')}
                autoComplete="given-name"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                error={errors.firstName}
                optional={type === 'commercial'}
              />
              <Input
                label={type === 'commercial' ? t('customers.contactLast') : t('customers.lastName')}
                autoComplete="family-name"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                error={errors.lastName}
                optional={type === 'commercial'}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label={t('common.phone')} type="tel" autoComplete="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} error={errors.phone} />
              <Input label={t('common.email')} type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} />
            </div>
            <DuplicateWarning phone={phone} email={email} />
            <Select
              label={t('customers.preferredLanguage')}
              value={language}
              onChange={(e) => setLanguage(e.target.value as Language)}
              options={[
                { value: 'en', label: t('common.lang.en') },
                { value: 'es', label: t('common.lang.es') },
              ]}
            />
            <SmsConsentFields consent={smsConsent} source={smsSource} onConsent={setSmsConsent} onSource={setSmsSource} />
            <Switch label={t('customers.emailOptOut')} description={t('customers.emailOptOutHint')} checked={emailOptOut} onCheckedChange={setEmailOptOut} />
          </div>
        </Card>

        <Card padding="lg">
          <CardHeader
            title={t('customers.firstAddress')}
            description={t('customers.firstAddressHint')}
            action={<Switch size="sm" label={t('customers.addAddress')} checked={withAddress} onCheckedChange={setWithAddress} />}
          />
          {withAddress ? <AddressFields value={address} onChange={setAddress} errors={errors} prefix="property." /> : null}
        </Card>

        <Card padding="lg">
          <CardHeader
            title={t('customers.contacts')}
            description={t('customers.contactsHint')}
            action={
              <Button
                size="sm"
                variant="secondary"
                iconLeft={<Plus aria-hidden />}
                onClick={() => setContacts((list) => [...list, { key: ++contactKey, name: '', role: '', phone: '', email: '', canApprove: true }])}
              >
                {t('customers.addContact')}
              </Button>
            }
          />
          {contacts.length ? (
            <div className="grid gap-4">
              {contacts.map((c, i) => (
                <div key={c.key} className="grid gap-3 rounded-lg border border-border p-4">
                  <div className="flex items-center justify-between gap-3">
                    <span className="flex items-center gap-2 font-semibold">
                      <UserRound aria-hidden className="size-4 text-subtle" />
                      {c.name || t('customers.contactN', { n: i + 1 })}
                    </span>
                    <IconButton label={t('common.remove')} icon={Trash2} variant="ghost" size="sm" onClick={() => setContacts((list) => list.filter((x) => x.key !== c.key))} />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Input label={t('common.name')} value={c.name} onChange={(e) => updateContact(c.key, { name: e.target.value })} error={errors[`contacts.${i}.name`]} required />
                    <Input label={t('customers.contactRole')} placeholder={t('customers.contactRolePh')} value={c.role} onChange={(e) => updateContact(c.key, { role: e.target.value })} optional />
                    <Input label={t('common.phone')} type="tel" value={c.phone} onChange={(e) => updateContact(c.key, { phone: e.target.value })} error={errors[`contacts.${i}.phone`]} optional />
                    <Input label={t('common.email')} type="email" value={c.email} onChange={(e) => updateContact(c.key, { email: e.target.value })} error={errors[`contacts.${i}.email`]} optional />
                  </div>
                  <Checkbox label={t('customers.canApprove')} description={t('customers.canApproveHint')} checked={c.canApprove} onChange={(e) => updateContact(c.key, { canApprove: e.target.checked })} />
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted">{t('customers.noContactsYet')}</p>
          )}
        </Card>

        <Card padding="lg">
          <Textarea label={t('job.internalNotes')} hint={t('jobForm.internalNotesHint')} value={internalNotes} onChange={(e) => setInternalNotes(e.target.value)} rows={3} autoGrow optional />
        </Card>

        {formError ? (
          <p role="alert" className="rounded-md border border-danger/25 bg-danger/10 px-4 py-3 text-sm text-danger">
            {formError}
          </p>
        ) : null}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="outline" onClick={() => navigate(-1)}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" size="lg" loading={create.isPending}>
            {t('customers.create')}
          </Button>
        </div>
      </form>
    </>
  );
}
