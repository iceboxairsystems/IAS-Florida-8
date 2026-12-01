import { useState } from 'react';
import { ChevronLeft, ChevronRight, EyeOff, ImageOff } from 'lucide-react';
import { Dialog, IconButton, Skeleton, cn, useFormatters } from '@ias/ui';
import type { AttachmentDto } from '@ias/shared';
import { attachmentUrl, useAuthedSrc } from '../lib/files';
import { useAppT } from '../i18n';

/** <img> for a team attachment (adds the session on native). */
export function AuthedImage({ path, size, alt, className }: { path: string; size: 'thumb' | 'full'; alt: string; className?: string }) {
  const src = useAuthedSrc(attachmentUrl(path, size));
  const [failed, setFailed] = useState(false);
  if (failed)
    return (
      <span className={cn('grid place-items-center bg-surface-2 text-subtle', className)}>
        <ImageOff aria-hidden className="size-6" />
      </span>
    );
  if (!src) return <Skeleton className={className} />;
  return <img src={src} alt={alt} loading="lazy" decoding="async" onError={() => setFailed(true)} className={className} />;
}

/** Thumbnail grid with a full-size viewer. */
export function PhotoGrid({ photos }: { photos: AttachmentDto[] }) {
  const t = useAppT();
  const f = useFormatters();
  const [index, setIndex] = useState<number | null>(null);
  const current = index === null ? null : photos[index];
  return (
    <>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {photos.map((photo, i) => (
          <li key={photo.id}>
            <button
              type="button"
              onClick={() => setIndex(i)}
              className="group relative block aspect-square w-full overflow-hidden rounded-lg border border-border bg-surface-2"
            >
              <AuthedImage
                path={photo.thumbUrl}
                size="thumb"
                alt={photo.caption ?? t('job.photoOf', { n: i + 1 })}
                className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
              />
              {!photo.visibleToCustomer ? (
                <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-pill bg-black/60 px-2 py-0.5 text-micro font-semibold text-white">
                  <EyeOff aria-hidden className="size-3" />
                  {t('job.internalOnly')}
                </span>
              ) : null}
              {photo.caption ? (
                <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/70 to-transparent px-2.5 pt-6 pb-2 text-left text-caption font-medium text-white">
                  {photo.caption}
                </span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
      <Dialog
        open={current != null}
        onClose={() => setIndex(null)}
        size="xl"
        title={current?.caption ?? t('job.photoOf', { n: (index ?? 0) + 1 })}
        description={current ? f.dateTime(current.createdAt) : undefined}
      >
        {current ? (
          <div className="grid gap-3">
            <div className="overflow-hidden rounded-lg bg-black">
              <AuthedImage path={current.url} size="full" alt={current.caption ?? ''} className="mx-auto max-h-[70dvh] w-auto object-contain" />
            </div>
            {photos.length > 1 ? (
              <div className="flex items-center justify-between">
                <IconButton
                  label={t('common.back')}
                  icon={ChevronLeft}
                  variant="outline"
                  onClick={() => setIndex((i) => ((i ?? 0) - 1 + photos.length) % photos.length)}
                />
                <span className="text-caption text-subtle tabular-nums">
                  {(index ?? 0) + 1} / {photos.length}
                </span>
                <IconButton label={t('common.next')} icon={ChevronRight} variant="outline" onClick={() => setIndex((i) => ((i ?? 0) + 1) % photos.length)} />
              </div>
            ) : null}
          </div>
        ) : null}
      </Dialog>
    </>
  );
}
