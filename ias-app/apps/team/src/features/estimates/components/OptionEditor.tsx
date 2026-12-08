import { useEffect, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { ArrowLeft, ArrowRight, BookOpen, Copy, PenSquare, Star, Trash2 } from 'lucide-react';
import type { EstimateDto, EstimateLineDto, EstimateOptionDto } from '@ias/shared';
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Input,
  Textarea,
  cn,
  useI18n,
  useToast,
} from '@ias/ui';
import { errorMessage } from '../../../lib/errors';
import {
  useDeleteOption,
  useDuplicateOption,
  useRecommendOption,
  useReorderOptions,
  useUpdateOption,
} from '../api';
import { useEstimatesT } from '../i18n';
import { LineRow } from './LineRow';
import { LineSheet } from './LineSheet';
import { PriceBookSheet } from './PriceBookSheet';
import { TotalsCard } from './TotalsCard';

/** Edits one option: name, recommended, description, its lines (price book or custom) and shows its totals. */
export function OptionEditor({
  estimate,
  option,
  editable,
  showCosts,
  updating,
  onSelect,
}: {
  estimate: EstimateDto;
  option: EstimateOptionDto;
  editable: boolean;
  showCosts: boolean;
  updating: boolean;
  onSelect: (optionId: string) => void;
}) {
  const t = useEstimatesT();
  const toast = useToast();
  const update = useUpdateOption(estimate.id);
  const recommend = useRecommendOption(estimate.id);
  const duplicate = useDuplicateOption(estimate.id);
  const remove = useDeleteOption(estimate.id);
  const reorder = useReorderOptions(estimate.id);
  const [name, setName] = useState(option.name);
  const [description, setDescription] = useState(option.description ?? '');
  const [pricebookOpen, setPricebookOpen] = useState(false);
  const [lineSheet, setLineSheet] = useState<{ open: boolean; line: EstimateLineDto | null }>({
    open: false,
    line: null,
  });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const index = estimate.options.findIndex((o) => o.id === option.id);
  // Lines read in the customer's language; the staff-facing totals follow the app language.
  const language = estimate.customer.language;
  const { language: appLanguage } = useI18n();

  useEffect(() => setName(option.name), [option.id, option.name]);
  useEffect(() => setDescription(option.description ?? ''), [option.id, option.description]);

  const fail = (e: Error) =>
    toast.error(t('estimates.option.saveFailed'), errorMessage(e, t('estimates.error.generic')));

  const saveName = () => {
    const next = name.trim();
    if (!next) {
      setName(option.name);
      return;
    }
    if (next !== option.name) update.mutate({ optionId: option.id, name: next }, { onError: fail });
  };
  const saveDescription = () => {
    const next = description.trim();
    if (next !== (option.description ?? ''))
      update.mutate({ optionId: option.id, description: next || null }, { onError: fail });
  };
  const move = (delta: number) => {
    const ids = estimate.options.map((o) => o.id);
    const target = index + delta;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target]!, ids[index]!];
    reorder.mutate(ids, { onError: fail });
  };

  const lines = [...option.lines].sort((a, b) => a.sortOrder - b.sortOrder);

  return (
    <Card padding="none" className="overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-border px-4 py-4 sm:px-5">
        {editable ? (
          <div className="flex items-end gap-2">
            <Input
              label={t('estimates.option.name')}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={saveName}
              onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
              maxLength={120}
              wrapperClassName="flex-1"
              className="font-semibold"
            />
            <Button
              variant={option.recommended ? 'secondary' : 'outline'}
              onClick={() => !option.recommended && recommend.mutate(option.id, { onError: fail })}
              loading={recommend.isPending}
              aria-pressed={option.recommended}
              iconLeft={<Star aria-hidden className={cn(option.recommended && 'fill-current')} />}
              className="h-12 shrink-0"
            >
              <span className="hidden sm:inline">
                {option.recommended
                  ? t('estimates.option.recommended')
                  : t('estimates.option.recommend')}
              </span>
              <span className="sr-only sm:hidden">
                {option.recommended
                  ? t('estimates.option.recommended')
                  : t('estimates.option.recommend')}
              </span>
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-heading">{option.name}</h3>
            {option.recommended ? (
              <span className="inline-flex items-center gap-1 text-caption font-bold text-accent">
                <Star aria-hidden className="size-3.5 fill-current" />
                {t('estimates.option.recommended')}
              </span>
            ) : null}
          </div>
        )}
        {editable ? (
          <Textarea
            label={t('estimates.option.description')}
            hint={t('estimates.option.descriptionHint')}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onBlur={saveDescription}
            optional
            rows={1}
            autoGrow
            maxLength={2000}
          />
        ) : option.description ? (
          <p className="text-sm text-muted">{option.description}</p>
        ) : null}
        {editable ? (
          <div className="flex flex-wrap items-center gap-1">
            <IconButton
              label={t('estimates.option.moveLeft')}
              icon={<ArrowLeft aria-hidden />}
              size="sm"
              variant="ghost"
              tooltip
              disabled={index <= 0 || reorder.isPending}
              onClick={() => move(-1)}
            />
            <IconButton
              label={t('estimates.option.moveRight')}
              icon={<ArrowRight aria-hidden />}
              size="sm"
              variant="ghost"
              tooltip
              disabled={index >= estimate.options.length - 1 || reorder.isPending}
              onClick={() => move(1)}
            />
            <Button
              variant="ghost"
              size="sm"
              iconLeft={<Copy aria-hidden />}
              loading={duplicate.isPending}
              disabled={estimate.options.length >= 6}
              onClick={() =>
                duplicate.mutate(option.id, {
                  onSuccess: (next) => {
                    const copy = [...next.options]
                      .sort((a, b) => b.sortOrder - a.sortOrder)
                      .find((o) => !estimate.options.some((p) => p.id === o.id));
                    if (copy) onSelect(copy.id);
                    toast.success(t('estimates.option.duplicated'));
                  },
                  onError: fail,
                })
              }
            >
              {t('estimates.option.duplicate')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              iconLeft={<Trash2 aria-hidden />}
              className="text-danger"
              disabled={estimate.options.length <= 1}
              onClick={() => setConfirmDelete(true)}
            >
              {t('estimates.option.delete')}
            </Button>
          </div>
        ) : null}
      </div>

      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-2">
        <div className="min-w-0 px-4 sm:px-5">
          {lines.length === 0 ? (
            <EmptyState
              size="sm"
              title={t('estimates.option.empty')}
              description={editable ? t('estimates.option.emptyHint') : undefined}
              className="py-6"
            />
          ) : (
            <ul className="relative divide-y divide-border">
              <AnimatePresence mode="popLayout" initial={false}>
                {lines.map((line) => (
                  <LineRow
                    key={line.id}
                    estimateId={estimate.id}
                    line={line}
                    editable={editable}
                    showCosts={showCosts}
                    onEdit={(l) => setLineSheet({ open: true, line: l })}
                  />
                ))}
              </AnimatePresence>
            </ul>
          )}
          {editable ? (
            <div className="grid grid-cols-1 gap-2 border-t border-border py-4 sm:grid-cols-2">
              <Button
                variant="secondary"
                size="lg"
                iconLeft={<BookOpen aria-hidden />}
                onClick={() => setPricebookOpen(true)}
              >
                {t('estimates.option.addFromPriceBook')}
              </Button>
              <Button
                variant="outline"
                size="lg"
                iconLeft={<PenSquare aria-hidden />}
                onClick={() => setLineSheet({ open: true, line: null })}
              >
                {t('estimates.option.addCustom')}
              </Button>
            </div>
          ) : null}
        </div>
        <div className="px-4 pb-4 sm:px-5 lg:pt-4 lg:pl-0">
          <div className="lg:sticky lg:top-24">
            <TotalsCard
              pricing={option.pricing}
              language={appLanguage}
              showCosts={showCosts}
              updating={updating}
            />
          </div>
        </div>
      </div>

      <PriceBookSheet
        open={pricebookOpen}
        onClose={() => setPricebookOpen(false)}
        estimateId={estimate.id}
        optionId={option.id}
        optionName={option.name}
        language={language}
        showCosts={showCosts}
      />
      <LineSheet
        estimateId={estimate.id}
        optionId={option.id}
        line={lineSheet.line}
        open={lineSheet.open}
        onClose={() => setLineSheet((s) => ({ ...s, open: false }))}
        showCosts={showCosts}
      />
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        danger
        title={t('estimates.option.deleteTitle', { name: option.name })}
        description={t('estimates.option.deleteBody')}
        confirmLabel={t('estimates.option.delete')}
        cancelLabel={t('estimates.common.cancel')}
        onConfirm={async () => {
          try {
            const next = await remove.mutateAsync(option.id);
            setConfirmDelete(false);
            const fallback = next.options[Math.max(0, index - 1)];
            if (fallback) onSelect(fallback.id);
          } catch (e) {
            fail(e as Error);
          }
        }}
      />
    </Card>
  );
}
