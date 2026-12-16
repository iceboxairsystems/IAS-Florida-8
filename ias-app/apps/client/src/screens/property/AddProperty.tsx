import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { MapPin } from 'lucide-react';
import { BUILDING_SHAPES, type BuildingShape, type County } from '@ias/shared';
import { Button, Card, Input, Select, useToast } from '@ias/ui';
import { useCreateProperty } from '../../api/portal';
import { Page } from '../../components/Page';
import { useErrorMessage } from '../../components/QueryState';
import { ApiError } from '../../lib/api';
import { safeReturnPath } from '../../lib/signin';
import { useAppT } from '../../i18n';

interface FormState {
  label: string;
  line1: string;
  line2: string;
  city: string;
  state: string;
  zip: string;
  county: County | '';
  /** '' = let the app choose (house for homes, office for businesses). */
  buildingShape: BuildingShape | '';
  floors: string;
}

type Field = keyof FormState;

export function AddPropertyScreen() {
  const t = useAppT();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const create = useCreateProperty();
  // Only a path inside the app ("//host" and full URLs are ignored: the router can't go there).
  const returnTo = safeReturnPath(params.get('return')) ?? '/my-home';
  const [form, setForm] = useState<FormState>({
    label: '',
    line1: '',
    line2: '',
    city: '',
    state: 'FL',
    zip: '',
    county: '',
    buildingShape: '',
    floors: '1',
  });
  const [errors, setErrors] = useState<Partial<Record<Field | 'form', string>>>({});

  const set = (key: Field, value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined, form: undefined }));
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const next: typeof errors = {};
    if (!form.line1.trim()) next.line1 = t('address.required');
    if (!form.city.trim()) next.city = t('address.required');
    if (!/^\d{5}(-\d{4})?$/.test(form.zip.trim())) next.zip = t('address.zipInvalid');
    if (!/^[A-Za-z]{2}$/.test(form.state.trim())) next.state = t('address.required');
    const floors = Number(form.floors.trim() || '1');
    if (!Number.isInteger(floors) || floors < 1 || floors > 60) next.floors = t('floors.invalid');
    setErrors(next);
    if (Object.keys(next).length) return;
    try {
      await create.mutateAsync({
        label: form.label.trim() || undefined,
        line1: form.line1.trim(),
        line2: form.line2.trim() || undefined,
        city: form.city.trim(),
        state: form.state.trim().toUpperCase(),
        zip: form.zip.trim(),
        county: form.county || undefined,
        buildingShape: form.buildingShape || undefined,
        floors,
      });
    } catch (error) {
      if (error instanceof ApiError && error.fields) {
        setErrors(Object.fromEntries(Object.entries(error.fields).map(([k, v]) => [k, v[0]])));
      } else setErrors({ form: errorMessage(error) });
      return;
    }
    // Saved: leaving the screen is not part of the request, so a navigation problem never reads as a failed save.
    toast.success(t('address.saved'));
    void navigate(returnTo, { replace: true });
  };

  return (
    <Page
      backTo={returnTo}
      backLabel={returnTo.startsWith('/request') ? t('request.title') : returnTo.startsWith('/membership') ? t('mem.title') : t('nav.myHome')}
      title={t('address.title')}
      subtitle={t('address.subtitle')}
      width="narrow"
    >
      <Card padding="lg" className="surface-lift">
        <form className="flex flex-col gap-5" onSubmit={onSubmit} noValidate>
          <Input
            label={t('address.label')}
            hint={t('address.labelHint')}
            placeholder={t('address.labelPlaceholder')}
            value={form.label}
            onChange={(e) => set('label', e.target.value)}
            error={errors.label}
            maxLength={60}
            optional
          />
          <Input
            label={t('address.line1')}
            autoComplete="address-line1"
            placeholder={t('address.line1Placeholder')}
            value={form.line1}
            onChange={(e) => set('line1', e.target.value)}
            error={errors.line1}
            leading={<MapPin aria-hidden className="size-4.5" />}
            maxLength={200}
          />
          <Input
            label={t('address.line2')}
            autoComplete="address-line2"
            value={form.line2}
            onChange={(e) => set('line2', e.target.value)}
            error={errors.line2}
            maxLength={100}
            optional
          />
          <Input
            label={t('address.city')}
            autoComplete="address-level2"
            placeholder={t('address.cityPlaceholder')}
            value={form.city}
            onChange={(e) => set('city', e.target.value)}
            error={errors.city}
            maxLength={100}
          />
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-4">
            <Input
              label={t('address.state')}
              autoComplete="address-level1"
              value={form.state}
              onChange={(e) => set('state', e.target.value.toUpperCase().slice(0, 2))}
              error={errors.state}
            />
            <Input
              label={t('address.zip')}
              autoComplete="postal-code"
              inputMode="numeric"
              placeholder="33134"
              value={form.zip}
              onChange={(e) => set('zip', e.target.value.replace(/[^\d-]/g, '').slice(0, 10))}
              error={errors.zip}
            />
          </div>
          <Select
            label={t('address.county')}
            value={form.county}
            onChange={(e) => set('county', e.target.value)}
            placeholder="—"
            options={[
              { value: 'miami_dade', label: t('address.county.miami_dade') },
              { value: 'broward', label: t('address.county.broward') },
              { value: 'other', label: t('address.county.other') },
            ]}
            hint={t('address.serviceArea')}
            optional
          />
          <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-4">
            <Select
              label={t('shape.label')}
              value={form.buildingShape}
              onChange={(e) => set('buildingShape', e.target.value)}
              options={[
                { value: '', label: t('shape.auto') },
                ...BUILDING_SHAPES.map((shape) => ({ value: shape, label: t(`shape.${shape}`) })),
              ]}
              error={errors.buildingShape}
              optional
            />
            <Input
              label={t('floors.label')}
              type="number"
              inputMode="numeric"
              min={1}
              max={60}
              step={1}
              value={form.floors}
              onChange={(e) => set('floors', e.target.value.replace(/[^\d]/g, '').slice(0, 2))}
              error={errors.floors}
            />
          </div>
          <p className="-mt-3 text-caption text-subtle">{t('shape.hint')}</p>
          {errors.form ? (
            <p role="alert" className="rounded-md border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
              {errors.form}
            </p>
          ) : null}
          <Button type="submit" size="lg" fullWidth loading={create.isPending}>
            {t('address.save')}
          </Button>
        </form>
      </Card>
    </Page>
  );
}
