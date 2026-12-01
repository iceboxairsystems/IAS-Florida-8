import { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { MANUAL_LINE_KINDS, type EstimateLineDto, type ManualLineKind } from '@ias/shared';
import { Button, Input, Select, Sheet, Switch, useToast } from '@ias/ui';
import { apiFieldErrors, errorMessage, type FieldErrors } from '../../../lib/errors';
import { centsToInput, parseMoneyInput } from '../../payments/money';
import { useAddLine, useUpdateLine } from '../api';
import { useEstimatesT } from '../i18n';
import { parseQuantity } from './QuantityStepper';

interface Form {
  kind: ManualLineKind;
  description: string;
  quantity: string;
  price: string;
  cost: string;
  taxable: boolean;
  memberDiscountEligible: boolean;
}

function toForm(line: EstimateLineDto | null): Form {
  return {
    kind: line?.kind ?? 'labor',
    description: line?.description ?? '',
    quantity: line ? String(line.quantity) : '1',
    price: line ? centsToInput(line.unitPriceCents) : '',
    cost: line?.unitCostCents != null ? centsToInput(line.unitCostCents) : '',
    taxable: line?.taxable ?? false,
    memberDiscountEligible: line?.memberDiscountEligible ?? true,
  };
}

/** A custom line (labor, a part not in the list, a discount) or changes to an existing line. */
export function LineSheet({
  estimateId,
  optionId,
  line,
  open,
  onClose,
  showCosts,
}: {
  estimateId: string;
  optionId: string;
  line: EstimateLineDto | null;
  open: boolean;
  onClose: () => void;
  showCosts: boolean;
}) {
  const t = useEstimatesT();
  const toast = useToast();
  const add = useAddLine(estimateId);
  const update = useUpdateLine(estimateId);
  const [form, setForm] = useState<Form>(() => toForm(line));
  const [errors, setErrors] = useState<FieldErrors>({});
  const set = <K extends keyof Form>(key: K, value: Form[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  useEffect(() => {
    if (open) {
      setForm(toForm(line));
      setErrors({});
    }
  }, [open, line]);

  const submit = () => {
    const next: FieldErrors = {};
    const quantity = parseQuantity(form.quantity);
    const price = parseMoneyInput(form.price);
    const cost = form.cost.trim() ? parseMoneyInput(form.cost) : null;
    if (!form.description.trim()) next.description = t('estimates.line.descriptionRequired');
    if (quantity === null) next.quantity = t('estimates.line.quantityInvalid');
    if (price === null) next.unitPriceCents = t('estimates.line.priceInvalid');
    if (form.cost.trim() && cost === null) next.unitCostCents = t('estimates.line.priceInvalid');
    setErrors(next);
    if (Object.keys(next).length || quantity === null || price === null) return;

    const input = {
      kind: form.kind,
      description: form.description.trim(),
      quantity,
      unitPriceCents: price,
      taxable: form.taxable,
      memberDiscountEligible: form.kind === 'discount' ? false : form.memberDiscountEligible,
      ...(showCosts ? { unitCostCents: cost } : {}),
    };
    const handlers = {
      onSuccess: () => {
        toast.success(line ? t('estimates.line.updated') : t('estimates.line.added'));
        onClose();
      },
      onError: (e: Error) => {
        setErrors(apiFieldErrors(e));
        toast.error(t('estimates.line.saveFailed'), errorMessage(e, t('estimates.error.generic')));
      },
    };
    if (line) update.mutate({ lineId: line.id, input }, handlers);
    else add.mutate({ optionId, input }, handlers);
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={line ? t('estimates.line.editTitle') : t('estimates.line.customTitle')}
      description={
        line?.priceBookItemId ? t('estimates.line.fromPriceBook') : t('estimates.line.customHint')
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('estimates.common.cancel')}
          </Button>
          <Button
            size="lg"
            onClick={submit}
            loading={add.isPending || update.isPending}
            iconLeft={<Save aria-hidden />}
          >
            {line ? t('estimates.common.save') : t('estimates.line.addLine')}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-4 pb-2">
        <Select
          label={t('estimates.line.kind')}
          value={form.kind}
          onChange={(e) => set('kind', e.target.value as ManualLineKind)}
          options={MANUAL_LINE_KINDS.map((k) => ({ value: k, label: t(`estimates.kind.${k}`) }))}
          wrapperClassName="col-span-2"
          error={errors.kind}
        />
        <Input
          label={t('estimates.line.description')}
          hint={t('estimates.line.descriptionHint')}
          value={form.description}
          onChange={(e) => set('description', e.target.value)}
          maxLength={500}
          error={errors.description}
          wrapperClassName="col-span-2"
        />
        <Input
          label={t('estimates.line.quantity')}
          inputMode="decimal"
          value={form.quantity}
          onChange={(e) => set('quantity', e.target.value)}
          error={errors.quantity}
        />
        <Input
          label={
            form.kind === 'discount'
              ? t('estimates.line.discountAmount')
              : t('estimates.line.unitPrice')
          }
          inputMode="decimal"
          leading={<span className="font-semibold text-subtle">$</span>}
          value={form.price}
          onChange={(e) => set('price', e.target.value)}
          error={errors.unitPriceCents}
        />
        {showCosts ? (
          <Input
            label={t('estimates.line.unitCost')}
            hint={t('estimates.totals.ownerOnly')}
            inputMode="decimal"
            optional
            leading={<span className="font-semibold text-subtle">$</span>}
            value={form.cost}
            onChange={(e) => set('cost', e.target.value)}
            error={errors.unitCostCents}
            wrapperClassName="col-span-2"
          />
        ) : null}
        <div className="col-span-2 flex flex-col divide-y divide-border rounded-xl border border-border px-4">
          <Switch
            label={t('estimates.line.taxable')}
            description={t('estimates.line.taxableHint')}
            checked={form.taxable}
            onCheckedChange={(v) => set('taxable', v)}
          />
          {form.kind !== 'discount' ? (
            <Switch
              label={t('estimates.line.memberEligible')}
              description={t('estimates.line.memberEligibleHint')}
              checked={form.memberDiscountEligible}
              onCheckedChange={(v) => set('memberDiscountEligible', v)}
            />
          ) : null}
        </div>
      </div>
    </Sheet>
  );
}
