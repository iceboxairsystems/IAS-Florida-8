import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Pencil, Trash2 } from 'lucide-react';
import { lineAmountCents, type EstimateLineDto } from '@ias/shared';
import { Badge, IconButton, MoneyText, useFormatters, useToast } from '@ias/ui';
import { errorMessage } from '../../../lib/errors';
import { EASE_OUT } from '../../../lib/motion';
import { useDeleteLine, useUpdateLine } from '../api';
import { useEstimatesT } from '../i18n';
import { QuantityStepper } from './QuantityStepper';

const QTY_DELAY_MS = 450;

/**
 * One line of an option. Quantity changes show at once and are sent after a
 * short pause (several taps on + become one request); the API answers with
 * the new totals.
 */
export function LineRow({
  estimateId,
  line,
  editable,
  showCosts,
  onEdit,
}: {
  estimateId: string;
  line: EstimateLineDto;
  editable: boolean;
  showCosts: boolean;
  onEdit: (line: EstimateLineDto) => void;
}) {
  const t = useEstimatesT();
  const f = useFormatters();
  const toast = useToast();
  const update = useUpdateLine(estimateId);
  const remove = useDeleteLine(estimateId);
  const [qty, setQty] = useState(line.quantity);
  const timer = useRef<number | undefined>(undefined);
  const pending = useRef(false);

  useEffect(() => {
    if (!pending.current) setQty(line.quantity);
  }, [line.quantity]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const changeQty = (next: number) => {
    setQty(next);
    pending.current = true;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      update.mutate(
        { lineId: line.id, input: { quantity: next } },
        {
          onSettled: () => {
            pending.current = false;
          },
          onError: (e) => {
            setQty(line.quantity);
            toast.error(
              t('estimates.line.saveFailed'),
              errorMessage(e, t('estimates.error.generic')),
            );
          },
        },
      );
    }, QTY_DELAY_MS);
  };

  const isDiscount = line.kind === 'discount';
  const amount = lineAmountCents(qty, line.unitPriceCents) * (isDiscount ? -1 : 1);
  // A "quote on site" item added without its price: the estimate can't go out like this.
  const unpriced = !isDiscount && line.unitPriceCents === 0;

  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: remove.isPending ? 0.4 : 1, y: 0 }}
      exit={{ opacity: 0, x: -24, transition: { duration: 0.18 } }}
      transition={{ duration: 0.26, ease: EASE_OUT }}
      className="flex flex-col gap-2.5 py-3.5"
    >
      <div className="flex items-start justify-between gap-3">
        <button
          type="button"
          onClick={() => editable && onEdit(line)}
          disabled={!editable}
          className="group min-w-0 text-left disabled:cursor-default"
        >
          <span className="text-[0.9375rem] leading-snug font-semibold text-fg group-enabled:group-hover:text-primary">
            {line.description}
            {editable ? (
              <Pencil aria-hidden className="ml-1.5 inline size-3.5 text-subtle opacity-70" />
            ) : null}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-1.5">
            <Badge size="sm" tone={isDiscount ? 'success' : 'neutral'}>
              {t(`estimates.kind.${line.kind}`)}
            </Badge>
            {unpriced ? (
              <Badge size="sm" tone="warning">
                {t('estimates.line.needsPrice')}
              </Badge>
            ) : null}
            {line.taxable ? (
              <span className="text-caption text-subtle">{t('estimates.line.taxable')}</span>
            ) : null}
            {line.memberDiscountEligible && !isDiscount ? (
              <span className="text-caption text-subtle">
                · {t('estimates.line.memberEligible')}
              </span>
            ) : null}
          </span>
        </button>
        <MoneyText cents={amount} strong className="shrink-0 pt-0.5" />
      </div>
      <div className="flex items-center justify-between gap-3">
        {editable ? (
          <QuantityStepper
            value={qty}
            onChange={changeQty}
            label={t('estimates.line.quantityOf', { item: line.description })}
          />
        ) : (
          <span className="text-sm text-muted tabular-nums">
            {f.number(qty)} × {f.money(line.unitPriceCents)}
          </span>
        )}
        <div className="flex items-center gap-1">
          <span className="text-right text-caption text-subtle tabular-nums">
            {editable ? `× ${f.money(line.unitPriceCents)}` : null}
            {showCosts && line.unitCostCents != null ? (
              <span className="block text-violet">
                {t('estimates.totals.cost')} {f.money(line.unitCostCents)}
              </span>
            ) : null}
          </span>
          {editable ? (
            <IconButton
              label={t('estimates.line.remove', { item: line.description })}
              icon={<Trash2 aria-hidden />}
              variant="ghost"
              className="text-danger"
              loading={remove.isPending}
              onClick={() =>
                remove.mutate(line.id, {
                  onError: (e) =>
                    toast.error(
                      t('estimates.line.removeFailed'),
                      errorMessage(e, t('estimates.error.generic')),
                    ),
                })
              }
            />
          ) : null}
        </div>
      </div>
    </motion.li>
  );
}
