import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronLeft, ChevronRight, Eye, EyeOff, Trash2, X } from 'lucide-react';
import type { AttachmentDto, EquipmentDto } from '@ias/shared';
import { ConfirmDialog, Portal, Spinner, Switch, cn, useFormatters, useToast } from '@ias/ui';
import { errorMessage } from '../../../lib/errors';
import { useSignedUrl } from '../../../lib/signedUrls';
import { useDeletePhoto, useUpdatePhoto } from '../api';
import { useFieldT } from '../i18n';

export interface PhotoViewerProps {
  jobId: string;
  photos: AttachmentDto[];
  equipment: EquipmentDto[];
  /** Index of the photo shown; null = closed. */
  index: number | null;
  onIndexChange: (index: number | null) => void;
  editable: boolean;
}

/** Full-screen photo with swipe / arrows, caption, customer visibility and delete. */
export function PhotoViewer({
  jobId,
  photos,
  equipment,
  index,
  onIndexChange,
  editable,
}: PhotoViewerProps) {
  const open = index !== null && photos.length > 0;
  return (
    <Portal>
      <AnimatePresence>
        {open ? (
          <ViewerLayer
            key="viewer"
            jobId={jobId}
            photos={photos}
            equipment={equipment}
            index={Math.min(index, photos.length - 1)}
            onIndexChange={onIndexChange}
            editable={editable}
          />
        ) : null}
      </AnimatePresence>
    </Portal>
  );
}

function ViewerLayer({
  jobId,
  photos,
  equipment,
  index,
  onIndexChange,
  editable,
}: PhotoViewerProps & { index: number }) {
  const t = useFieldT();
  const f = useFormatters();
  const toast = useToast();
  const photo = photos[index]!;
  const closeRef = useRef<HTMLButtonElement>(null);
  const restoreRef = useRef<Element | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [caption, setCaption] = useState(photo.caption ?? '');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const update = useUpdatePhoto(jobId);
  const del = useDeletePhoto(jobId);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const unit = equipment.find((e) => e.id === photo.equipmentId);
  const thumbUrl = useSignedUrl({ kind: 'attachment', id: photo.id, size: 'thumb' }).url;
  const fullUrl = useSignedUrl({ kind: 'attachment', id: photo.id, size: 'full' }).url;

  const close = () => onIndexChange(null);
  const go = (delta: number) => onIndexChange((index + delta + photos.length) % photos.length);

  useEffect(() => setCaption(photo.caption ?? ''), [photo.id, photo.caption]);

  useEffect(() => {
    restoreRef.current = document.activeElement;
    closeRef.current?.focus();
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
      if (restoreRef.current instanceof HTMLElement) restoreRef.current.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (confirmDelete) return;
      const target = e.target as HTMLElement | null;
      if (target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA') {
        if (e.key === 'Escape') target.blur();
        return;
      }
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const saveCaption = () => {
    const next = caption.trim();
    if (next === (photo.caption ?? '')) return;
    update.mutate(
      { id: photo.id, input: { caption: next || null } },
      {
        onError: (e) =>
          toast.error(t('field.photos.saveFailed'), errorMessage(e, t('field.error.generic'))),
      },
    );
  };

  const onPointerDown = (e: PointerEvent) => {
    swipe.current = { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (e: PointerEvent) => {
    const start = swipe.current;
    swipe.current = null;
    if (!start || photos.length < 2) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
  };

  const round =
    'grid size-12 place-items-center rounded-full bg-white/12 text-white backdrop-blur transition-colors hover:bg-white/22 focus-visible:outline-2 focus-visible:outline-white';

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label={t('field.photos.viewer', { n: index + 1, total: photos.length })}
      className="fixed inset-0 z-[85] flex flex-col bg-[#02060c] text-white"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
    >
      <div className="flex items-center gap-2 px-3 pt-[max(0.75rem,var(--ias-safe-top))] pb-2">
        <button
          ref={closeRef}
          type="button"
          className={round}
          onClick={close}
          aria-label={t('field.common.close')}
        >
          <X aria-hidden className="size-6" />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <div className="text-sm font-bold tabular-nums">
            {index + 1} / {photos.length}
          </div>
          <div className="truncate text-caption text-white/70">
            {unit ? unit.name || t(`equipment.type.${unit.type}`) : t('field.photos.general')} ·{' '}
            {f.dateTime(photo.createdAt)}
          </div>
        </div>
        {editable ? (
          <button
            type="button"
            className={cn(round, 'text-[#fda4af]')}
            onClick={() => setConfirmDelete(true)}
            aria-label={t('field.photos.delete')}
          >
            <Trash2 aria-hidden className="size-5.5" />
          </button>
        ) : (
          <span className="size-12" />
        )}
      </div>

      <div
        className="relative min-h-0 flex-1 touch-pan-y select-none"
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
      >
        {loaded !== photo.id ? (
          <div className="absolute inset-0 grid place-items-center">
            {thumbUrl ? (
              <img
                src={thumbUrl}
                alt=""
                className="max-h-full max-w-full scale-105 object-contain opacity-60 blur-md"
              />
            ) : null}
            <Spinner className="absolute text-[2rem] text-white" />
          </div>
        ) : null}
        {fullUrl ? (
          <img
            key={photo.id}
            src={fullUrl}
            alt={photo.caption ?? t('field.photos.photoN', { n: index + 1 })}
            onLoad={() => setLoaded(photo.id)}
            className={cn(
              'absolute inset-0 m-auto max-h-full max-w-full object-contain transition-opacity duration-200',
              loaded === photo.id ? 'opacity-100' : 'opacity-0',
            )}
            draggable={false}
          />
        ) : null}
        {photos.length > 1 ? (
          <>
            <button
              type="button"
              className={cn(round, 'absolute top-1/2 left-3 -translate-y-1/2')}
              onClick={() => go(-1)}
              aria-label={t('field.photos.previous')}
            >
              <ChevronLeft aria-hidden className="size-7" />
            </button>
            <button
              type="button"
              className={cn(round, 'absolute top-1/2 right-3 -translate-y-1/2')}
              onClick={() => go(1)}
              aria-label={t('field.photos.next')}
            >
              <ChevronRight aria-hidden className="size-7" />
            </button>
          </>
        ) : null}
      </div>

      <div className="flex flex-col gap-3 bg-[#050b14]/90 px-4 pt-3 pb-[max(1rem,var(--ias-safe-bottom))] backdrop-blur">
        {editable ? (
          <>
            <label className="flex flex-col gap-1.5">
              <span className="text-caption font-semibold text-white/75">
                {t('field.photos.caption')}
              </span>
              <input
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                onBlur={saveCaption}
                onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
                maxLength={500}
                placeholder={t('field.photos.captionPlaceholder')}
                className="h-12 rounded-md border border-white/25 bg-white/8 px-3.5 text-base text-white placeholder:text-white/45 focus:border-[#7dd3fc] focus:outline-none"
              />
            </label>
            <div className="flex items-center justify-between gap-3 rounded-md bg-white/6 px-3.5 py-2">
              <span className="flex items-center gap-2 text-sm font-semibold">
                {photo.visibleToCustomer ? (
                  <Eye aria-hidden className="size-4.5" />
                ) : (
                  <EyeOff aria-hidden className="size-4.5" />
                )}
                {t('field.photos.visible')}
              </span>
              <Switch
                aria-label={t('field.photos.visible')}
                checked={photo.visibleToCustomer}
                onCheckedChange={(visibleToCustomer) =>
                  update.mutate(
                    { id: photo.id, input: { visibleToCustomer } },
                    {
                      onError: (e) =>
                        toast.error(
                          t('field.photos.saveFailed'),
                          errorMessage(e, t('field.error.generic')),
                        ),
                    },
                  )
                }
              />
            </div>
          </>
        ) : photo.caption ? (
          <p className="text-[0.9375rem]">{photo.caption}</p>
        ) : null}
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        danger
        title={t('field.photos.deleteTitle')}
        description={t('field.photos.deleteBody')}
        confirmLabel={t('field.photos.delete')}
        cancelLabel={t('field.common.cancel')}
        onConfirm={async () => {
          try {
            await del.mutateAsync(photo.id);
            setConfirmDelete(false);
            if (photos.length <= 1) close();
            else if (index >= photos.length - 1) onIndexChange(index - 1);
            toast.success(t('field.photos.deleted'));
          } catch (e) {
            toast.error(t('field.photos.deleteFailed'), errorMessage(e, t('field.error.generic')));
          }
        }}
      />
    </motion.div>
  );
}
