import { useCallback, useRef, useState } from 'react';
import { usePhotoItems, type PhotoItem } from '@ias/ui';
import { ApiError } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { useAddPhotosToCache } from './api';
import { shrinkPhoto, uploadJobPhotos, type PhotoUploadFields } from './upload';

/** At most this many photos travel at once (a weak cell signal does better one or two at a time). */
const PARALLEL = 2;

/**
 * Upload queue for one job: each photo shows its own progress, failed ones
 * keep their file so "Retry" sends them again. Finished photos move into the
 * job's photo list (cache) and leave the queue.
 */
export function usePhotoUploads(jobId: string, failedMessage: string, offlineMessage: string) {
  const { photos, addFiles, remove, update } = usePhotoItems();
  const addToCache = useAddPhotosToCache(jobId);
  const fieldsById = useRef(new Map<string, PhotoUploadFields>());
  const queue = useRef<PhotoItem[]>([]);
  const active = useRef(0);
  const [lastError, setLastError] = useState<string | null>(null);

  const pump = useCallback(() => {
    while (active.current < PARALLEL && queue.current.length) {
      const item = queue.current.shift()!;
      active.current += 1;
      update(item.id, { status: 'uploading', progress: 0.03, error: undefined });
      void (async () => {
        try {
          const file = item.file ? await shrinkPhoto(item.file) : null;
          if (!file) throw new Error('missing file');
          const saved = await uploadJobPhotos(
            jobId,
            [file],
            fieldsById.current.get(item.id) ?? {},
            (p) => update(item.id, { progress: Math.max(0.03, p) }),
          );
          addToCache(saved);
          fieldsById.current.delete(item.id);
          remove(item.id);
        } catch (error) {
          // The tile only has room for a short label; the reason goes in the status line.
          update(item.id, { status: 'error', error: failedMessage });
          setLastError(
            error instanceof ApiError && error.status === 0
              ? offlineMessage
              : errorMessage(error, failedMessage),
          );
        } finally {
          active.current -= 1;
          pump();
        }
      })();
    }
  }, [jobId, update, remove, addToCache, failedMessage, offlineMessage]);

  const add = useCallback(
    (files: File[], fields: PhotoUploadFields) => {
      const items = addFiles(files);
      items.forEach((item) => fieldsById.current.set(item.id, fields));
      queue.current.push(...items);
      pump();
    },
    [addFiles, pump],
  );

  const retry = useCallback(
    (id: string) => {
      const item = photos.find((p) => p.id === id);
      if (!item) return;
      update(id, { status: 'pending', progress: 0, error: undefined });
      queue.current.push(item);
      pump();
    },
    [photos, update, pump],
  );

  const discard = useCallback(
    (id: string) => {
      queue.current = queue.current.filter((p) => p.id !== id);
      fieldsById.current.delete(id);
      remove(id);
    },
    [remove],
  );

  return {
    items: photos,
    add,
    retry,
    discard,
    pendingCount: photos.filter((p) => p.status === 'pending' || p.status === 'uploading').length,
    failedCount: photos.filter((p) => p.status === 'error').length,
    lastError,
  };
}

export type PhotoUploads = ReturnType<typeof usePhotoUploads>;
