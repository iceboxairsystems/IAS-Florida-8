import { useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import type { Language, PortalCodeRequestedResponse, PortalRegisterInput } from '@ias/shared';
import { Button, Checkbox, Input, SegmentedControl, Textarea, useI18n } from '@ias/ui';
import { useBusiness } from '../../api/business';
import { AuthCard, AuthLayout } from '../../components/AuthLayout';
import { Rich } from '../../components/Rich';
import { ApiError, api } from '../../lib/api';
import { LINKS } from '../../lib/config';
import { formatPhoneInput, parseContact, type ContactPayload, type RegisterFormDraft } from '../../lib/signin';
import { useAppT } from '../../i18n';
import { usePageTitle } from '../../lib/title';
import type { SignInLocationState } from './SignIn';

type FormState = RegisterFormDraft;

type Errors = Partial<Record<'name' | 'phone' | 'email' | 'terms' | 'form', string>>;

/** New customer sign-up → code → "we're reviewing your account". */
export function RegisterScreen() {
  const t = useAppT();
  usePageTitle(t('register.title'));
  // A demo API signs the person in at once and sends nothing: the form must not promise a text message.
  const { signInWithoutCode } = useBusiness();
  const navigate = useNavigate();
  const location = useLocation();
  // The account's language is the one on screen: the header EN/ES toggle and the control below both set it.
  const { language, setLanguage } = useI18n();
  // Back from the code step ("wrong number"): the form comes back as it was typed.
  const draft = (location.state as { form?: RegisterFormDraft } | null)?.form;
  const [form, setForm] = useState<FormState>({
    name: draft?.name ?? '',
    phone: draft?.phone ?? '',
    email: draft?.email ?? '',
    details: draft?.details ?? '',
    smsConsent: draft?.smsConsent ?? false,
    terms: draft?.terms ?? false,
  });
  const [errors, setErrors] = useState<Errors>({});
  const [submitting, setSubmitting] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined, form: undefined }));
  };

  const validate = (): { errors: Errors; payload: PortalRegisterInput | null; contact: ContactPayload | null } => {
    const next: Errors = {};
    if (form.name.trim().length < 2) next.name = t('register.error.name');
    const phone = form.phone.trim() ? parseContact('phone', form.phone) : null;
    const email = form.email.trim() ? parseContact('email', form.email) : null;
    if (phone && !phone.ok) next.phone = t('signin.error.phone_invalid');
    if (email && !email.ok) next.email = t('signin.error.email_invalid');
    if (!phone && !email) next.phone = t('register.error.contact');
    if (!form.terms) next.terms = t('register.termsRequired');
    if (Object.keys(next).length) return { errors: next, payload: null, contact: null };
    const phoneValue = phone?.ok ? phone.contact.phone : undefined;
    const emailValue = email?.ok ? email.contact.email : undefined;
    return {
      errors: {},
      payload: {
        name: form.name.trim(),
        phone: phoneValue,
        email: emailValue,
        language,
        smsConsent: Boolean(phoneValue) && form.smsConsent,
        signupDetails: form.details.trim() || undefined,
      },
      // The API sends the code to the phone when there is one, otherwise to the email.
      contact: phoneValue ? { phone: phoneValue } : { email: emailValue! },
    };
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const { errors: found, payload, contact } = validate();
    setErrors(found);
    if (!payload || !contact) {
      if (found.name) nameRef.current?.focus();
      else if (found.phone) phoneRef.current?.focus();
      return;
    }
    setSubmitting(true);
    try {
      const response = await api.post<PortalCodeRequestedResponse>('/auth/portal/register', payload);
      const state: SignInLocationState = {
        registered: {
          contact,
          method: contact.phone ? 'phone' : 'email',
          value: contact.phone ? formatPhoneInput(contact.phone.replace(/^\+1/, '')) : contact.email!,
          form,
          // Local demo: the sign-in screen verifies it on its own (no code to type).
          ...(response.demoCode ? { demoCode: response.demoCode } : {}),
        },
      };
      navigate('/sign-in', { state });
    } catch (error) {
      if (error instanceof ApiError && error.fields) {
        setErrors({
          name: error.fields.name?.[0],
          phone: error.fields.phone?.[0],
          email: error.fields.email?.[0],
          form: error.fields.name || error.fields.phone || error.fields.email ? undefined : error.message,
        });
      } else {
        setErrors({ form: error instanceof ApiError && error.status === 429 ? t('signin.error.rate_limited') : error instanceof Error ? error.message : t('common.error.body') });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const hasPhone = form.phone.replace(/\D/g, '').length > 0;

  return (
    <AuthLayout>
      <div className="flex flex-1 flex-col justify-center py-4 sm:py-8">
        <AuthCard>
          <button
            type="button"
            onClick={() => navigate('/welcome')}
            className="-mt-1 -ml-2 mb-3 inline-flex h-11 items-center gap-1.5 rounded-pill pr-3 pl-2 text-sm font-semibold text-muted hover:text-fg"
          >
            <ArrowLeft aria-hidden className="size-4.5" />
            {t('signin.backToWelcome')}
          </button>
          <h1 className="font-display text-title font-normal text-fg">{t('register.title')}</h1>
          <p className="mt-1.5 text-[0.9375rem] text-muted">{t('register.subtitle')}</p>

          <form className="mt-6 flex flex-col gap-5" onSubmit={onSubmit} noValidate>
            <Input
              ref={nameRef}
              label={t('register.name')}
              autoComplete="name"
              placeholder={t('register.namePlaceholder')}
              value={form.name}
              onChange={(e) => set('name', e.target.value)}
              error={errors.name}
              maxLength={120}
            />

            <fieldset className="flex flex-col gap-4">
              <legend className="mb-1 text-caption text-muted">{t('register.contactRule')}</legend>
              <Input
                ref={phoneRef}
                label={t('register.phone')}
                type="tel"
                inputMode="tel"
                autoComplete="tel-national"
                placeholder={t('signin.phonePlaceholder')}
                hint={signInWithoutCode ? t('register.demoPhoneHint') : t('register.phoneHint')}
                value={form.phone}
                onChange={(e) => set('phone', formatPhoneInput(e.target.value))}
                error={errors.phone}
              />
              <Input
                label={t('register.email')}
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="off"
                spellCheck={false}
                placeholder={t('signin.emailPlaceholder')}
                hint={t('register.emailHint')}
                value={form.email}
                onChange={(e) => set('email', e.target.value)}
                error={errors.email}
                optional
              />
            </fieldset>

            <div className="flex flex-col gap-2">
              <span className="text-sm font-semibold text-fg">{t('register.language')}</span>
              <SegmentedControl<Language>
                aria-label={t('register.language')}
                fullWidth
                value={language}
                onChange={setLanguage}
                options={[
                  { value: 'en', label: 'English' },
                  { value: 'es', label: 'Español' },
                ]}
              />
            </div>

            <Textarea
              label={t('register.details')}
              hint={t('register.detailsHint')}
              placeholder={t('register.detailsPlaceholder')}
              value={form.details}
              onChange={(e) => set('details', e.target.value)}
              rows={2}
              autoGrow
              maxLength={500}
              optional
            />

            <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface-2/60 p-3.5">
              <Checkbox
                label={t('register.smsTitle')}
                description={hasPhone ? t('register.smsBody') : t('register.smsNeedsPhone')}
                checked={hasPhone && form.smsConsent}
                disabled={!hasPhone}
                onChange={(e) => set('smsConsent', e.target.checked)}
              />
              <Checkbox
                label={
                  <Rich
                    text={t('register.terms')}
                    values={{
                      terms: (
                        <a href={LINKS.terms} target="_blank" rel="noreferrer" className="font-semibold text-primary underline-offset-2 hover:underline">
                          {t('register.termsLink')}
                        </a>
                      ),
                      privacy: (
                        <a href={LINKS.privacy} target="_blank" rel="noreferrer" className="font-semibold text-primary underline-offset-2 hover:underline">
                          {t('register.privacyLink')}
                        </a>
                      ),
                    }}
                  />
                }
                checked={form.terms}
                onChange={(e) => set('terms', e.target.checked)}
                error={errors.terms}
              />
            </div>

            {errors.form ? (
              <p role="alert" className="rounded-md border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
                {errors.form}
              </p>
            ) : null}

            <Button type="submit" size="lg" fullWidth loading={submitting}>
              {submitting ? t('register.submitting') : signInWithoutCode ? t('register.demoSubmit') : t('register.submit')}
            </Button>
          </form>
        </AuthCard>
        <p className="mt-6 text-center text-sm text-muted">
          {t('register.haveAccount')}{' '}
          <Link to="/sign-in" className="inline-flex min-h-11 items-center font-semibold text-primary hover:underline">
            {t('welcome.signIn')}
          </Link>
        </p>
      </div>
    </AuthLayout>
  );
}
