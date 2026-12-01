import { useEffect, useState, type KeyboardEvent, type TouchEvent } from 'react';
import { ChevronLeft, ChevronRight, ImageOff } from 'lucide-react';
import { Dialog, Skeleton, cn, useFormatters } from '@ias/ui';
import { api } from '../lib/api';
import { isNative } from '../lib/platform';
import { getSessionToken } from '../lib/session';
import { useAppT } from '../i18n';

export interface PhotoRef {
  id: string;
  /** Path under /api/v1, e.g. /portal/attachments/<id>/file */
  path: string;
  caption: string | null;
  createdAt?: string;
}

/**
 * Image URL for a protected file. On the web the session cookie goes with the
 * <img> request; in the native app we fetch it with the bearer token.
 */
export function useProtectedImage(path: string | null, size: 'thumb' | 'full' = 'full'): { src: string | null; failed: boolean } {
  const url = path ? api.url(path, { size }) : null;
  const native = isNative();
  const [state, setState] = useState<{ src: string | null; failed: boolean }>({ src: native ? null : url, failed: false });

  useEffect(() => {
    if (!url) return;
    if (!native) {
      setState({ src: url, failed: false });
      return;
    }
    let objectUrl: string | null = null;
    let cancelled = false;
    void (async () => {
      try {
        const token = await getSessionToken();
        const response = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
        if (!response.ok) throw new Error(String(response.status));
        objectUrl = URL.createObjectURL(await response.blob());
        if (!cancelled) setState({ src: objectUrl, failed: false });
      } catch {
        if (!cancelled) setState({ src: null, failed: true });
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url, native]);

  return state;
}

function ProtectedImg({ path, size, alt, className, onError }: { path: string; size: 'thumb' | 'full'; alt: string; className?: string; onError?: () => void }) {
  const { src, failed } = useProtectedImage(path, size);
  const [broken, setBroken] = useState(false);
  if (failed || broken) {
    return (
      <span className={cn('grid place-items-center bg-surface-2 text-subtle', className)}>
        <ImageOff aria-hidden className="size-6" />
      </span>
    );
  }
  if (!src) return <Skeleton className={className} />;
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      className={className}
      onError={() => {
        setBroken(true);
        onError?.();
      }}
    />
  );
}

/** Thumbnail grid that opens a viewer. */
export function PhotoGrid({ photos, className }: { photos: PhotoRef[]; className?: string }) {
  const t = useAppT();
  const [open, setOpen] = useState<number | null>(null);
  if (!photos.length) return null;
  return (
    <>
      <ul className={cn('grid grid-cols-3 gap-2 sm:grid-cols-4', className)}>
        {photos.map((photo, index) => (
          <li key={photo.id}>
            <button
              type="button"
              onClick={() => setOpen(index)}
              aria-label={t('photo.open', { n: index + 1, total: photos.length })}
              className="group relative block aspect-square w-full overflow-hidden rounded-lg border border-border bg-surface-2"
            >
              <ProtectedImg
                path={photo.path}
                size="thumb"
                alt={photo.caption ?? ''}
                className="size-full object-cover transition-transform duration-300 group-hover:scale-105"
              />
            </button>
          </li>
        ))}
      </ul>
      <PhotoViewer photos={photos} index={open} onIndexChange={setOpen} />
    </>
  );
}

/** Full-size photo with caption, arrows, swipe and keyboard. */
export function PhotoViewer({ photos, index, onIndexChange }: { photos: PhotoRef[]; index: number | null; onIndexChange: (index: number | null) => void }) {
  const t = useAppT();
  const f = useFormatters();
  const [touchX, setTouchX] = useState<number | null>(null);
  const photo = index !== null ? photos[index] : undefined;
  const total = photos.length;
  const go = (delta: number) => {
    if (index === null) return;
    onIndexChange((index + delta + total) % total);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowRight') go(1);
    if (event.key === 'ArrowLeft') go(-1);
  };
  const onTouchStart = (event: TouchEvent) => setTouchX(event.touches[0]?.clientX ?? null);
  const onTouchEnd = (event: TouchEvent) => {
    const end = event.changedTouches[0]?.clientX;
    if (touchX !== null && end !== undefined && Math.abs(end - touchX) > 50) go(end < touchX ? 1 : -1);
    setTouchX(null);
  };

  return (
    <Dialog
      open={Boolean(photo)}
      onClose={() => onIndexChange(null)}
      title={t('photo.viewer', { n: (index ?? 0) + 1, total })}
      description={photo?.caption ?? (photo?.createdAt ? f.dateTime(photo.createdAt) : undefined)}
      size="xl"
    >
      {photo ? (
        <div className="flex flex-col gap-3" onKeyDown={onKeyDown} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
          <div className="relative grid min-h-64 place-items-center overflow-hidden rounded-lg bg-black/80">
            <ProtectedImg key={photo.id} path={photo.path} size="full" alt={photo.caption ?? ''} className="max-h-[65dvh] w-full object-contain" />
          </div>
          {total > 1 ? (
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => go(-1)}
                aria-label={t('photo.prev')}
                className="grid size-12 place-items-center rounded-full border border-border-strong text-fg hover:bg-fg/6"
              >
                <ChevronLeft aria-hidden className="size-5" />
              </button>
              <span className="text-sm text-muted tabular-nums" aria-live="polite">
                {(index ?? 0) + 1} / {total}
              </span>
              <button
                type="button"
                onClick={() => go(1)}
                aria-label={t('photo.next')}
                className="grid size-12 place-items-center rounded-full border border-border-strong text-fg hover:bg-fg/6"
              >
                <ChevronRight aria-hidden className="size-5" />
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </Dialog>
  );
}
