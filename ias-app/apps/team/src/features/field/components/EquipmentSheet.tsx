import { useEffect, useState, type FormEvent } from 'react';
import { Save } from 'lucide-react';
import {
  EQUIPMENT_TYPES,
  REFRIGERANTS,
  equipmentCreateSchema,
  equipmentUpdateSchema,
  type EquipmentDto,
  type EquipmentType,
  type JobEquipmentInput,
} from '@ias/shared';
import { Button, Input, Select, Sheet, Textarea, useToast } from '@ias/ui';
import {
  apiFieldErrors,
  errorMessage,
  zodFieldErrors,
  type FieldErrors,
} from '../../../lib/errors';
import { useSaveEquipment } from '../api';
import { useFieldT } from '../i18n';

interface FormState {
  type: EquipmentType;
  name: string;
  brand: string;
  model: string;
  serial: string;
  tonnage: string;
  refrigerant: string;
  filterSize: string;
  installDate: string;
  location: string;
  notes: string;
}

function toForm(e: EquipmentDto | null): FormState {
  return {
    type: e?.type ?? 'split_system',
    name: e?.name ?? '',
    brand: e?.brand ?? '',
    model: e?.model ?? '',
    serial: e?.serial ?? '',
    tonnage: e?.tonnage != null ? String(e.tonnage) : '',
    refrigerant: e?.refrigerant ?? '',
    filterSize: e?.filterSize ?? '',
    installDate: e?.installDate ?? '',
    location: e?.location ?? '',
    notes: e?.notes ?? '',
  };
}

/** Values for the API: blank text becomes null, tonnage a number. */
export function equipmentPayload(form: FormState) {
  const text = (v: string) => (v.trim() ? v.trim() : null);
  const tons = form.tonnage.trim() ? Number(form.tonnage.replace(',', '.')) : null;
  return {
    type: form.type,
    name: text(form.name),
    brand: text(form.brand),
    model: text(form.model),
    serial: text(form.serial),
    tonnage: tons,
    refrigerant: (form.refrigerant || null) as (typeof REFRIGERANTS)[number] | null,
    filterSize: text(form.filterSize),
    installDate: form.installDate || null,
    location: text(form.location),
    notes: text(form.notes),
  };
}

/** Add a unit found on site, or fix its details (model, serial from the nameplate…). */
export function EquipmentSheet({
  jobId,
  open,
  equipment,
  onClose,
}: {
  jobId: string;
  open: boolean;
  equipment: EquipmentDto | null;
  onClose: () => void;
}) {
  const t = useFieldT();
  const toast = useToast();
  const save = useSaveEquipment(jobId);
  const [form, setForm] = useState<FormState>(() => toForm(equipment));
  const [errors, setErrors] = useState<FieldErrors>({});

  useEffect(() => {
    if (open) {
      setForm(toForm(equipment));
      setErrors({});
    }
  }, [open, equipment]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    const values = equipmentPayload(form);
    const parsed = equipment
      ? equipmentUpdateSchema.safeParse(values)
      : equipmentCreateSchema.safeParse(values);
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    const input: JobEquipmentInput = equipment ? { equipmentId: equipment.id, ...values } : values;
    save.mutate(input, {
      onSuccess: () => {
        toast.success(equipment ? t('field.equipment.saved') : t('field.equipment.added'));
        onClose();
      },
      onError: (e) => {
        setErrors(apiFieldErrors(e));
        toast.error(t('field.equipment.saveFailed'), errorMessage(e, t('field.error.generic')));
      },
    });
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={equipment ? t('field.equipment.editTitle') : t('field.equipment.addTitle')}
      description={t('field.equipment.sheetHint')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('field.common.cancel')}
          </Button>
          <Button
            size="lg"
            onClick={() => submit()}
            loading={save.isPending}
            iconLeft={<Save aria-hidden />}
          >
            {equipment ? t('field.common.save') : t('field.equipment.add')}
          </Button>
        </>
      }
    >
      <form
        onSubmit={submit}
        className="grid grid-cols-2 gap-x-3 gap-y-4 pb-2 sm:gap-x-4"
        noValidate
      >
        <Select
          label={t('field.equipment.type')}
          value={form.type}
          onChange={(e) => set('type', e.target.value as EquipmentType)}
          options={EQUIPMENT_TYPES.map((type) => ({
            value: type,
            label: t(`equipment.type.${type}`),
          }))}
          error={errors.type}
          wrapperClassName="col-span-2"
        />
        <Input
          label={t('field.equipment.name')}
          hint={t('field.equipment.nameHint')}
          value={form.name}
          onChange={(e) => set('name', e.target.value)}
          error={errors.name}
          optional
          wrapperClassName="col-span-2"
        />
        <Input
          label={t('equipment.brand')}
          value={form.brand}
          onChange={(e) => set('brand', e.target.value)}
          error={errors.brand}
          optional
        />
        <Input
          label={t('equipment.model')}
          value={form.model}
          onChange={(e) => set('model', e.target.value)}
          error={errors.model}
          optional
          autoCapitalize="characters"
        />
        <Input
          label={t('equipment.serial')}
          value={form.serial}
          onChange={(e) => set('serial', e.target.value)}
          error={errors.serial}
          optional
          autoCapitalize="characters"
        />
        <Input
          label={t('equipment.tonnage')}
          inputMode="decimal"
          value={form.tonnage}
          onChange={(e) => set('tonnage', e.target.value)}
          error={errors.tonnage}
          optional
          trailing={<span className="text-sm text-subtle">{t('field.equipment.tons')}</span>}
        />
        <Select
          label={t('equipment.refrigerant')}
          value={form.refrigerant}
          onChange={(e) => set('refrigerant', e.target.value)}
          options={[
            { value: '', label: '—' },
            ...REFRIGERANTS.map((r) => ({
              value: r,
              label:
                r === 'unknown'
                  ? t('equipment.unknown')
                  : r === 'other'
                    ? t('field.equipment.other')
                    : r,
            })),
          ]}
          error={errors.refrigerant}
          optional
        />
        <Input
          label={t('equipment.filter')}
          placeholder="20x25x1"
          value={form.filterSize}
          onChange={(e) => set('filterSize', e.target.value)}
          error={errors.filterSize}
          optional
        />
        <Input
          label={t('equipment.installed')}
          type="date"
          value={form.installDate}
          onChange={(e) => set('installDate', e.target.value)}
          error={errors.installDate}
          optional
        />
        <Input
          label={t('equipment.location')}
          placeholder={t('field.equipment.locationPlaceholder')}
          value={form.location}
          onChange={(e) => set('location', e.target.value)}
          error={errors.location}
          optional
          wrapperClassName="col-span-2"
        />
        <Textarea
          label={t('field.equipment.notes')}
          hint={t('field.equipment.notesHint')}
          value={form.notes}
          onChange={(e) => set('notes', e.target.value)}
          error={errors.notes}
          optional
          rows={2}
          autoGrow
          wrapperClassName="col-span-2"
        />
        <button type="submit" hidden />
      </form>
    </Sheet>
  );
}
