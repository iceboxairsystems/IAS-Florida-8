import { useMemo, useState } from 'react';
import { CloudOff, CloudUpload, Tag } from 'lucide-react';
import { PHOTO_MAX_FILES, type JobDetailDto } from '@ias/shared';
import { ConfirmDialog, PhotoPicker, Switch, cn, useToast, type PhotoItem } from '@ias/ui';
import { errorMessage } from '../../../lib/errors';
import { useSignedUrls } from '../../../lib/signedUrls';
import { useDeletePhoto } from '../api';
import { useFieldT } from '../i18n';
import { isFieldEditable } from '../jobState';
import type { PhotoUploads } from '../usePhotoUploads';
import { PhotoViewer } from './PhotoViewer';

const ALL = 'all';
const BLANK_IMAGE = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const GENERAL = 'general';

/**
 * Photos of the job: camera or library, uploads with progress and retry,
 * tagged to a piece of equipment, thumbnails that open full screen.
 */
export function PhotosTab({ job, uploads }: { job: JobDetailDto; uploads: PhotoUploads }) {
  const t = useFieldT();
  const editable = isFieldEditable(job);
  const [filter, setFilter] = useState<string>(ALL);
  const [visible, setVisible] = useState(true);
  const [viewer, setViewer] = useState<number | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const del = useDeletePhoto(job.id);
  const toast = useToast();

  const shown = useMemo(
    () =>
      job.photos
        .filter((p) =>
          filter === ALL ? true : filter === GENERAL ? !p.equipmentId : p.equipmentId === filter,
        )
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)),
    [job.photos, filter],
  );
  const queue = uploads.items;
  const thumbs = useSignedUrls(shown.map((p) => ({ kind: 'attachment' as const, id: p.id, size: 'thumb' as const })));
  const items: PhotoItem[] = [
    ...shown.map((p, i) => ({
      id: p.id,
      // Transparent pixel while the signed link loads (the tile shows its background).
      url: thumbs.get(p.id) ?? BLANK_IMAGE,
      name: p.caption ?? t('field.photos.photoN', { n: i + 1 }),
    })),
    ...queue,
  ];
  const chips = [
    { id: ALL, label: t('field.photos.all'), count: job.photos.length },
    ...job.equipment.map((e) => ({
      id: e.id,
      label: e.name || t(`equipment.type.${e.type}`),
      count: job.photos.filter((p) => p.equipmentId === e.id).length,
    })),
    {
      id: GENERAL,
      label: t('field.photos.general'),
      count: job.photos.filter((p) => !p.equipmentId).length,
    },
  ];
  const tagEquipment = filter !== ALL && filter !== GENERAL ? filter : null;
  const tagLabel = chips.find((c) => c.id === filter)?.label;

  return (
    <div className="flex flex-col gap-4">
      {job.equipment.length ? (
        <div
          className="scrollbar-none -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0"
          role="group"
          aria-label={t('field.photos.filter')}
        >
          {chips.map((chip) => {
            const active = chip.id === filter;
            return (
              <button
                key={chip.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(chip.id)}
                className={cn(
                  'inline-flex h-11 shrink-0 items-center gap-2 rounded-pill border px-4 text-sm font-semibold transition-colors',
                  active
                    ? 'border-primary bg-primary/14 text-primary'
                    : 'border-border-strong/60 bg-surface-1 text-muted hover:text-fg',
                )}
              >
                {chip.label}
                <span
                  className={cn(
                    'rounded-pill px-1.5 text-caption tabular-nums',
                    active ? 'bg-primary/20' : 'bg-fg/8',
                  )}
                >
                  {chip.count}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}

      {editable ? (
        <div className="flex flex-col gap-2 rounded-xl border border-border bg-surface-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <span className="flex items-center gap-2 text-sm text-muted">
            <Tag aria-hidden className="size-4 shrink-0 text-primary" />
            {tagEquipment
              ? t('field.photos.taggedTo', { name: tagLabel ?? '' })
              : t('field.photos.untagged')}
          </span>
          <Switch
            size="sm"
            label={t('field.photos.visibleNew')}
            checked={visible}
            onCheckedChange={setVisible}
            className="min-h-0 py-0"
          />
        </div>
      ) : null}

      {uploads.failedCount ? (
        <p
          className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-sm text-fg"
          role="alert"
        >
          <CloudOff aria-hidden className="mt-0.5 size-4.5 shrink-0 text-danger" />
          <span>
            <span className="font-bold">
              {t(
                uploads.failedCount === 1 ? 'field.photos.failedOne' : 'field.photos.failedCount',
                {
                  count: uploads.failedCount,
                },
              )}
            </span>
            {uploads.lastError ? <span className="text-muted"> {uploads.lastError}</span> : null}
          </span>
        </p>
      ) : uploads.pendingCount ? (
        <p className="flex items-center gap-2 text-sm font-semibold text-primary" role="status">
          <CloudUpload aria-hidden className="size-4.5" />
          {t('field.photos.uploadingCount', { count: uploads.pendingCount })}
        </p>
      ) : null}

      <PhotoPicker
        photos={items}
        label={t('field.photos.title')}
        hint={t('field.photos.hint')}
        disabled={!editable}
        max={editable ? undefined : items.length}
        onAdd={(files) => {
          for (let i = 0; i < files.length; i += PHOTO_MAX_FILES) {
            uploads.add(files.slice(i, i + PHOTO_MAX_FILES), {
              equipmentId: tagEquipment,
              visibleToCustomer: visible,
            });
          }
        }}
        onRetry={uploads.retry}
        onRemove={(id) => {
          if (queue.some((q) => q.id === id)) uploads.discard(id);
          else if (editable) setDeleteId(id);
        }}
        onOpen={(photo) => {
          const index = shown.findIndex((p) => p.id === photo.id);
          if (index >= 0) setViewer(index);
        }}
      />

      <PhotoViewer
        jobId={job.id}
        photos={shown}
        equipment={job.equipment}
        index={viewer}
        onIndexChange={setViewer}
        editable={editable}
      />
      <ConfirmDialog
        open={deleteId !== null}
        onClose={() => setDeleteId(null)}
        danger
        title={t('field.photos.deleteTitle')}
        description={t('field.photos.deleteBody')}
        confirmLabel={t('field.photos.delete')}
        cancelLabel={t('field.common.cancel')}
        onConfirm={async () => {
          if (!deleteId) return;
          try {
            await del.mutateAsync(deleteId);
            setDeleteId(null);
            toast.success(t('field.photos.deleted'));
          } catch (e) {
            toast.error(t('field.photos.deleteFailed'), errorMessage(e, t('field.error.generic')));
          }
        }}
      />
    </div>
  );
}
