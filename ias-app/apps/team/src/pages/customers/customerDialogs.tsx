import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Button, Checkbox, DateInput, Dialog, Input, Select, Switch, Textarea, useToast } from '@ias/ui';
import {
  BUILDING_SHAPES,
  EQUIPMENT_SPOTS,
  EQUIPMENT_TYPES,
  REFRIGERANTS,
  defaultBuildingShape,
  inferEquipmentSpot,
  contactCreateSchema,
  customerUpdateSchema,
  equipmentCreateSchema,
  propertyCreateSchema,
  type BuildingShape,
  type ContactDto,
  type CustomerDetailDto,
  type CustomerType,
  type EquipmentSpot,
  type EquipmentDto,
  type EquipmentType,
  type Language,
  type PropertyDto,
  type Refrigerant,
} from '@ias/shared';
import { useCustomerMutations } from '../../api/customers';
import { AddressFields, EMPTY_ADDRESS, SmsConsentFields, addressInput, type AddressValue } from '../../components/CustomerForms';
import { apiFieldErrors, errorMessage, zodFieldErrors, type FieldErrors } from '../../lib/errors';
import { useAppT } from '../../i18n';

function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-md border border-danger/25 bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
      {message}
    </p>
  );
}

function Footer({ onClose, busy, onSave, label }: { onClose: () => void; busy: boolean; onSave: () => void; label?: string }) {
  const t = useAppT();
  return (
    <>
      <Button variant="outline" onClick={onClose}>
        {t('common.cancel')}
      </Button>
      <Button onClick={onSave} loading={busy}>
        {label ?? t('common.save')}
      </Button>
    </>
  );
}

export function EditCustomerDialog({ customer, onClose }: { customer: CustomerDetailDto; onClose: () => void }) {
  const t = useAppT();
  const toast = useToast();
  const { update } = useCustomerMutations(customer.id);
  const [form, setForm] = useState({
    firstName: customer.firstName ?? '',
    lastName: customer.lastName ?? '',
    companyName: customer.companyName ?? '',
    phone: customer.phone ?? '',
    email: customer.email ?? '',
    language: customer.language,
    smsConsent: customer.smsConsent,
    smsConsentSource: 'office_phone',
    emailOptOut: customer.emailOptOut,
    internalNotes: customer.internalNotes ?? '',
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));

  const save = async () => {
    const { smsConsentSource, ...rest } = form;
    const body = { ...rest, ...(form.smsConsent !== customer.smsConsent ? { smsConsentSource } : {}) };
    const parsed = customerUpdateSchema.safeParse(body);
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    try {
      await update.mutateAsync(parsed.data);
      toast.success(t('common.saved'));
      onClose();
    } catch (err) {
      setErrors(apiFieldErrors(err));
      setError(errorMessage(err, t('common.errorRetry')));
    }
  };

  return (
    <Dialog open onClose={onClose} size="lg" title={t('customers.edit')} footer={<Footer onClose={onClose} busy={update.isPending} onSave={save} />}>
      <div className="grid gap-4">
        {customer.type === 'commercial' ? (
          <Input label={t('customers.companyName')} value={form.companyName} onChange={(e) => set('companyName', e.target.value)} error={errors.companyName} />
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label={t('customers.firstName')} value={form.firstName} onChange={(e) => set('firstName', e.target.value)} error={errors.firstName} />
          <Input label={t('customers.lastName')} value={form.lastName} onChange={(e) => set('lastName', e.target.value)} error={errors.lastName} />
          <Input label={t('common.phone')} type="tel" value={form.phone} onChange={(e) => set('phone', e.target.value)} error={errors.phone} />
          <Input label={t('common.email')} type="email" value={form.email} onChange={(e) => set('email', e.target.value)} error={errors.email} />
        </div>
        <Select
          label={t('customers.preferredLanguage')}
          value={form.language}
          onChange={(e) => set('language', e.target.value as Language)}
          options={[
            { value: 'en', label: t('common.lang.en') },
            { value: 'es', label: t('common.lang.es') },
          ]}
        />
        <SmsConsentFields
          consent={form.smsConsent}
          source={form.smsConsentSource}
          onConsent={(v) => set('smsConsent', v)}
          onSource={(v) => set('smsConsentSource', v)}
        />
        <Switch label={t('customers.emailOptOut')} description={t('customers.emailOptOutHint')} checked={form.emailOptOut} onCheckedChange={(v) => set('emailOptOut', v)} />
        <Textarea label={t('job.internalNotes')} hint={t('jobForm.internalNotesHint')} value={form.internalNotes} onChange={(e) => set('internalNotes', e.target.value)} rows={3} autoGrow />
        <FormError message={error} />
      </div>
    </Dialog>
  );
}

export function PropertyDialog({
  customerId,
  customerType,
  property,
  onClose,
}: {
  customerId: string;
  customerType: CustomerType;
  property: PropertyDto | null;
  onClose: () => void;
}) {
  const t = useAppT();
  const toast = useToast();
  const { addProperty, updateProperty } = useCustomerMutations(customerId);
  const [shape, setShape] = useState<BuildingShape | ''>(property?.buildingShape ?? '');
  const [floors, setFloors] = useState(String(property?.floors ?? 1));
  const [value, setValue] = useState<AddressValue>(
    property
      ? {
          label: property.label ?? '',
          line1: property.line1,
          line2: property.line2 ?? '',
          city: property.city,
          state: property.state,
          zip: property.zip,
          county: property.county,
          accessNotes: property.accessNotes ?? '',
          isBilling: property.isBilling,
        }
      : { ...EMPTY_ADDRESS, isBilling: false },
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const busy = addProperty.isPending || updateProperty.isPending;

  const save = async () => {
    const parsed = propertyCreateSchema.safeParse({
      ...addressInput(value),
      buildingShape: shape || null,
      floors: floors.trim() === '' ? 1 : Number(floors),
    });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    try {
      if (property) await updateProperty.mutateAsync({ id: property.id, input: parsed.data });
      else await addProperty.mutateAsync(parsed.data);
      toast.success(t('common.saved'));
      onClose();
    } catch (err) {
      setErrors(apiFieldErrors(err));
      setError(errorMessage(err, t('common.errorRetry')));
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={property ? t('customers.editAddress') : t('customers.addAddress')}
      footer={<Footer onClose={onClose} busy={busy} onSave={save} />}
    >
      <div className="grid gap-4">
        <AddressFields value={value} onChange={setValue} errors={errors} />
        <div className="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <Select
            label={t('customers.shape')}
            hint={t('customers.shapeHint')}
            value={shape}
            onChange={(e) => setShape(e.target.value as BuildingShape | '')}
            error={errors.buildingShape}
            options={[
              { value: '', label: t('customers.shapeAuto', { shape: t(`shape.${defaultBuildingShape(customerType)}`) }) },
              ...BUILDING_SHAPES.map((v) => ({ value: v, label: t(`shape.${v}`) })),
            ]}
          />
          <Input
            label={t('customers.floors')}
            type="number"
            inputMode="numeric"
            min={1}
            max={60}
            value={floors}
            onChange={(e) => setFloors(e.target.value)}
            error={errors.floors}
          />
        </div>
        <FormError message={error} />
      </div>
    </Dialog>
  );
}

interface EquipmentForm {
  type: EquipmentType;
  name: string;
  brand: string;
  model: string;
  serial: string;
  tonnage: string;
  seer: string;
  refrigerant: Refrigerant | '';
  filterSize: string;
  installDate: string;
  warrantyExpires: string;
  location: string;
  /** '' = automatic (from the location text and the type). */
  spot: EquipmentSpot | '';
  floor: string;
  notes: string;
  retired: boolean;
}

export function EquipmentDialog({
  customerId,
  propertyId,
  equipment,
  onClose,
}: {
  customerId: string;
  propertyId: string;
  equipment: EquipmentDto | null;
  onClose: () => void;
}) {
  const t = useAppT();
  const toast = useToast();
  const { addEquipment, updateEquipment, removeEquipment } = useCustomerMutations(customerId);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [form, setForm] = useState<EquipmentForm>({
    type: equipment?.type ?? 'split_system',
    name: equipment?.name ?? '',
    brand: equipment?.brand ?? '',
    model: equipment?.model ?? '',
    serial: equipment?.serial ?? '',
    tonnage: equipment?.tonnage != null ? String(equipment.tonnage) : '',
    seer: equipment?.seer != null ? String(equipment.seer) : '',
    refrigerant: (equipment?.refrigerant as Refrigerant | null) ?? '',
    filterSize: equipment?.filterSize ?? '',
    installDate: equipment?.installDate ?? '',
    warrantyExpires: equipment?.warrantyExpires ?? '',
    location: equipment?.location ?? '',
    spot: equipment?.spot ?? '',
    floor: equipment?.floor != null ? String(equipment.floor) : '',
    notes: equipment?.notes ?? '',
    retired: equipment?.status === 'retired',
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof EquipmentForm>(key: K, value: EquipmentForm[K]) => setForm((f) => ({ ...f, [key]: value }));
  const busy = addEquipment.isPending || updateEquipment.isPending;

  const num = (v: string) => (v.trim() === '' ? null : Number(v.replace(',', '.')));
  const save = async () => {
    const body = {
      type: form.type,
      status: form.retired ? ('retired' as const) : ('active' as const),
      name: form.name,
      brand: form.brand,
      model: form.model,
      serial: form.serial,
      tonnage: num(form.tonnage),
      seer: num(form.seer),
      refrigerant: form.refrigerant || null,
      filterSize: form.filterSize,
      installDate: form.installDate || null,
      warrantyExpires: form.warrantyExpires || null,
      location: form.location,
      spot: form.spot || null,
      floor: form.floor.trim() === '' ? null : Number(form.floor),
      notes: form.notes,
    };
    const parsed = equipmentCreateSchema.safeParse(body);
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    try {
      if (equipment) await updateEquipment.mutateAsync({ id: equipment.id, input: parsed.data });
      else await addEquipment.mutateAsync({ propertyId, input: parsed.data });
      toast.success(t('common.saved'));
      onClose();
    } catch (err) {
      setErrors(apiFieldErrors(err));
      setError(errorMessage(err, t('common.errorRetry')));
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={equipment ? t('customers.editEquipment') : t('customers.addEquipment')}
      footer={
        <>
          {equipment ? (
            <Button variant="ghost" className="text-danger sm:mr-auto" iconLeft={<Trash2 aria-hidden />} onClick={() => setConfirmRemove(true)} disabled={busy}>
              {t('customers.removeEquipment')}
            </Button>
          ) : null}
          <Footer onClose={onClose} busy={busy} onSave={save} />
        </>
      }
    >
      {equipment && confirmRemove ? (
        <div role="alert" className="mb-4 rounded-lg border border-danger/30 bg-danger/10 p-4">
          <p className="font-semibold text-fg">
            {t('customers.removeEquipmentTitle', { name: equipment.name || t(`equipment.type.${equipment.type}`) })}
          </p>
          <p className="mt-1 text-sm text-muted">{t('customers.removeEquipmentBody')}</p>
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setConfirmRemove(false)} disabled={removeEquipment.isPending}>
              {t('common.cancel')}
            </Button>
            <Button
              size="sm"
              variant="danger"
              loading={removeEquipment.isPending}
              onClick={async () => {
                try {
                  const { result } = await removeEquipment.mutateAsync(equipment.id);
                  toast.success(result === 'deleted' ? t('customers.equipmentDeleted') : t('customers.equipmentRetired'));
                  onClose();
                } catch (err) {
                  setConfirmRemove(false);
                  setError(errorMessage(err, t('common.errorRetry')));
                }
              }}
            >
              {t('customers.removeEquipment')}
            </Button>
          </div>
        </div>
      ) : null}
      <div className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label={t('common.type')}
            value={form.type}
            onChange={(e) => set('type', e.target.value as EquipmentType)}
            options={EQUIPMENT_TYPES.map((v) => ({ value: v, label: t(`equipment.type.${v}`) }))}
          />
          <Input label={t('customers.equipmentName')} placeholder={t('customers.equipmentNamePh')} value={form.name} onChange={(e) => set('name', e.target.value)} optional />
          <Input label={t('equipment.brand')} value={form.brand} onChange={(e) => set('brand', e.target.value)} optional />
          <Input label={t('equipment.model')} value={form.model} onChange={(e) => set('model', e.target.value)} optional />
          <Input label={t('equipment.serial')} value={form.serial} onChange={(e) => set('serial', e.target.value)} optional className="font-mono" />
          <Input
            label={t('equipment.tonnage')}
            inputMode="decimal"
            value={form.tonnage}
            onChange={(e) => set('tonnage', e.target.value)}
            error={errors.tonnage}
            trailing={<span className="pr-2 text-caption">{t('customers.tons')}</span>}
            optional
          />
          <Input label="SEER" inputMode="decimal" value={form.seer} onChange={(e) => set('seer', e.target.value)} error={errors.seer} optional />
          <Select
            label={t('equipment.refrigerant')}
            value={form.refrigerant}
            onChange={(e) => set('refrigerant', e.target.value as Refrigerant | '')}
            options={[{ value: '', label: '—' }, ...REFRIGERANTS.map((r) => ({ value: r, label: r === 'other' ? t('customers.other') : r === 'unknown' ? t('common.unknown') : r }))]}
          />
          <Input label={t('equipment.filter')} placeholder="20x25x1" value={form.filterSize} onChange={(e) => set('filterSize', e.target.value)} optional />
          <Input label={t('equipment.location')} placeholder={t('customers.locationPh')} value={form.location} onChange={(e) => set('location', e.target.value)} optional />
          <Select
            label={t('customers.spot')}
            value={form.spot}
            onChange={(e) => set('spot', e.target.value as EquipmentSpot | '')}
            error={errors.spot}
            options={[
              { value: '', label: t('customers.spotAuto', { spot: t(`spot.${inferEquipmentSpot(form.type, form.location)}`) }) },
              ...EQUIPMENT_SPOTS.map((v) => ({ value: v, label: t(`spot.${v}`) })),
            ]}
          />
          <Input
            label={t('customers.floor')}
            hint={t('customers.floorHint')}
            type="number"
            inputMode="numeric"
            min={1}
            max={60}
            placeholder="1"
            value={form.floor}
            onChange={(e) => set('floor', e.target.value)}
            error={errors.floor}
            optional
          />
          <DateInput label={t('customers.installDate')} value={form.installDate} onChange={(v) => set('installDate', v)} error={errors.installDate} />
          <DateInput label={t('customers.warranty')} value={form.warrantyExpires} onChange={(v) => set('warrantyExpires', v)} error={errors.warrantyExpires} />
        </div>
        <Textarea label={t('common.notes')} hint={t('jobForm.internalNotesHint')} value={form.notes} onChange={(e) => set('notes', e.target.value)} rows={2} autoGrow optional />
        {equipment ? <Checkbox label={t('customers.retired')} checked={form.retired} onChange={(e) => set('retired', e.target.checked)} /> : null}
        <FormError message={error} />
      </div>
    </Dialog>
  );
}

export function ContactDialog({ customerId, contact, onClose }: { customerId: string; contact: ContactDto | null; onClose: () => void }) {
  const t = useAppT();
  const toast = useToast();
  const { addContact, updateContact } = useCustomerMutations(customerId);
  const [form, setForm] = useState({
    name: contact?.name ?? '',
    role: contact?.role ?? '',
    phone: contact?.phone ?? '',
    email: contact?.email ?? '',
    language: contact?.language ?? ('en' as Language),
    canApprove: contact?.canApprove ?? true,
    isPrimary: contact?.isPrimary ?? false,
    smsConsent: contact?.smsConsent ?? false,
    smsConsentSource: 'office_phone',
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));
  const busy = addContact.isPending || updateContact.isPending;

  const save = async () => {
    const parsed = contactCreateSchema.safeParse(form);
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    try {
      if (contact) {
        const { smsConsentSource, ...rest } = parsed.data;
        await updateContact.mutateAsync({ id: contact.id, input: { ...rest, ...(rest.smsConsent !== contact.smsConsent ? { smsConsentSource } : {}) } });
      } else await addContact.mutateAsync(parsed.data);
      toast.success(t('common.saved'));
      onClose();
    } catch (err) {
      setErrors(apiFieldErrors(err));
      setError(errorMessage(err, t('common.errorRetry')));
    }
  };

  return (
    <Dialog open onClose={onClose} size="lg" title={contact ? t('customers.editContact') : t('customers.addContact')} footer={<Footer onClose={onClose} busy={busy} onSave={save} />}>
      <div className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label={t('common.name')} value={form.name} onChange={(e) => set('name', e.target.value)} error={errors.name} required />
          <Input label={t('customers.contactRole')} placeholder={t('customers.contactRolePh')} value={form.role} onChange={(e) => set('role', e.target.value)} optional />
          <Input label={t('common.phone')} type="tel" value={form.phone} onChange={(e) => set('phone', e.target.value)} error={errors.phone} optional />
          <Input label={t('common.email')} type="email" value={form.email} onChange={(e) => set('email', e.target.value)} error={errors.email} optional />
        </div>
        <Select
          label={t('customers.preferredLanguage')}
          value={form.language}
          onChange={(e) => set('language', e.target.value as Language)}
          options={[
            { value: 'en', label: t('common.lang.en') },
            { value: 'es', label: t('common.lang.es') },
          ]}
        />
        <Checkbox label={t('customers.canApprove')} description={t('customers.canApproveHint')} checked={form.canApprove} onChange={(e) => set('canApprove', e.target.checked)} />
        <Checkbox label={t('customers.primaryContact')} checked={form.isPrimary} onChange={(e) => set('isPrimary', e.target.checked)} />
        <SmsConsentFields consent={form.smsConsent} source={form.smsConsentSource} onConsent={(v) => set('smsConsent', v)} onSource={(v) => set('smsConsentSource', v)} />
        <FormError message={error} />
      </div>
    </Dialog>
  );
}
