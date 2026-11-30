import { useCallback, useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Camera, Check, ImagePlus, Images, RotateCw, X } from 'lucide-react';
import { cn } from '../lib/cn';
import { useT } from '../providers/I18nProvider';
import { Button } from './Button';

export type PhotoStatus = 'pending' | 'uploading' | 'done' | 'error';

export interface PhotoItem {
  id: string;
  /** Preview URL (object URL or remote URL). */
  url: string;
  name?: string;
  status?: PhotoStatus;
  /** Upload progress 0–1. */
  progress?: number;
  error?: string;
  /** Original file, when picked on this device. */
  file?: File;
}

/**
 * Plug a native camera (e.g. Capacitor Camera) instead of the browser file input.
 * Each function returns the picked files; return [] when the user cancels.
 */
export interface PhotoSourceAdapter {
  takePhoto?: () => Promise<File[]>;
  pickFromLibrary?: () => Promise<File[]>;
}

export interface PhotoPickerProps {
  photos: PhotoItem[];
  onAdd: (files: File[]) => void;
  onRemove?: (id: string) => void;
  onRetry?: (id: string) => void;
  /** Tap on a thumbnail (open a viewer). */
  onOpen?: (photo: PhotoItem, index: number) => void;
  adapter?: PhotoSourceAdapter;
  /** Maximum number of photos. */
  max?: number;
  label?: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
  /** Custom overlay per photo (replaces the built-in progress / error overlay). */
  renderOverlay?: (photo: PhotoItem) => ReactNode;
  accept?: string;
  className?: string;
}

function ProgressRing({ value }: { value: number }) {
  const r = 18;
  const c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 44 44" className="size-12 -rotate-90" aria-hidden>
      <circle cx="22" cy="22" r={r} fill="none" stroke="rgb(255 255 255 / 0.25)" strokeWidth="4" />
      <circle
        cx="22"
        cy="22"
        r={r}
        fill="none"
        stroke="#7dd3fc"
        strokeWidth="4"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - Math.min(1, Math.max(0, value)))}
        className="transition-[stroke-dashoffset] duration-300"
      />
    </svg>
  );
}

/**
 * Photo capture for technicians: camera (capture="environment") or library, multiple,
 * previews, remove, upload progress. Pass `adapter` to use the native camera in the app.
 */
export function PhotoPicker({
  photos,
  onAdd,
  onRemove,
  onRetry,
  onOpen,
  adapter,
  max,
  label,
  hint,
  disabled,
  renderOverlay,
  accept = 'image/*',
  className,
}: PhotoPickerProps) {
  const t = useT();
  const id = useId();
  const cameraInput = useRef<HTMLInputElement>(null);
  const libraryInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const full = max !== undefined && photos.length >= max;
  const blocked = disabled || full;

  const add = (files: File[]) => {
    const images = files.filter((f) => f.type.startsWith('image/') || accept !== 'image/*');
    const room = max === undefined ? images.length : Math.max(0, max - photos.length);
    if (images.length && room) onAdd(images.slice(0, room));
  };

  const pick = async (source: 'camera' | 'library') => {
    const fn = source === 'camera' ? adapter?.takePhoto : adapter?.pickFromLibrary;
    if (fn) {
      add(await fn());
      return;
    }
    (source === 'camera' ? cameraInput : libraryInput).current?.click();
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    if (!blocked) add(Array.from(event.dataTransfer.files));
  };

  const buttons = (
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" onClick={() => pick('camera')} disabled={blocked} iconLeft={<Camera aria-hidden />}>
        {t('photos.takePhoto')}
      </Button>
      <Button variant="outline" onClick={() => pick('library')} disabled={blocked} iconLeft={<Images aria-hidden />}>
        {t('photos.library')}
      </Button>
    </div>
  );

  return (
    <div
      className={cn('flex flex-col gap-3', className)}
      onDragOver={(e) => {
        e.preventDefault();
        if (!blocked) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <div className="flex items-end justify-between gap-3">
        <div className="flex flex-col">
          <span className="text-sm font-semibold text-fg">{label ?? t('photos.label')}</span>
          {hint ? <span className="text-caption text-subtle">{hint}</span> : null}
        </div>
        {max !== undefined ? (
          <span className="text-caption text-subtle tabular-nums">{t('photos.limit', { count: photos.length, max })}</span>
        ) : null}
      </div>

      <input
        ref={cameraInput}
        id={`${id}-camera`}
        type="file"
        accept={accept}
        capture="environment"
        multiple
        hidden
        onChange={(e) => {
          add(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />
      <input
        ref={libraryInput}
        id={`${id}-library`}
        type="file"
        accept={accept}
        multiple
        hidden
        onChange={(e) => {
          add(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />

      {photos.length === 0 ? (
        <div
          className={cn(
            'flex flex-col items-center gap-4 rounded-xl border-2 border-dashed px-5 py-8 text-center transition-colors',
            dragging ? 'border-primary bg-primary/8' : 'border-border-strong/60 bg-surface-1',
          )}
        >
          <span className="grid size-14 place-items-center rounded-2xl bg-primary/12 text-primary">
            <ImagePlus aria-hidden className="size-7" strokeWidth={1.6} />
          </span>
          <p className="max-w-xs text-sm text-muted">{t('photos.empty')}</p>
          {buttons}
        </div>
      ) : (
        <>
          <ul
            role="list"
            className={cn(
              'grid grid-cols-3 gap-2 rounded-xl transition-colors sm:grid-cols-4 lg:grid-cols-5',
              dragging && 'bg-primary/8 outline-2 outline-offset-4 outline-primary outline-dashed',
            )}
          >
            <AnimatePresence initial={false}>
              {photos.map((photo, index) => (
                <motion.li
                  key={photo.id}
                  layout
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.85 }}
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  className="group/photo relative aspect-square overflow-hidden rounded-lg border border-border bg-surface-2"
                >
                  <button
                    type="button"
                    onClick={() => onOpen?.(photo, index)}
                    disabled={!onOpen}
                    className="block size-full disabled:cursor-default"
                    aria-label={photo.name ?? `${t('photos.label')} ${index + 1}`}
                  >
                    <img src={photo.url} alt="" className="size-full object-cover" loading="lazy" />
                  </button>
                  {renderOverlay ? (
                    renderOverlay(photo)
                  ) : photo.status === 'uploading' || photo.status === 'pending' ? (
                    <div className="absolute inset-0 grid place-items-center bg-[rgb(5_11_20/0.55)] backdrop-blur-[2px]">
                      <div className="relative grid place-items-center">
                        <ProgressRing value={photo.progress ?? 0} />
                        <span className="absolute text-[0.6875rem] font-bold text-white tabular-nums">
                          {Math.round((photo.progress ?? 0) * 100)}%
                        </span>
                      </div>
                      <span className="visually-hidden" aria-live="polite">
                        {t('photos.uploading', { percent: Math.round((photo.progress ?? 0) * 100) })}
                      </span>
                    </div>
                  ) : photo.status === 'error' ? (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-[rgb(76_5_25/0.7)] p-2 text-center">
                      <span className="text-[0.6875rem] font-semibold text-white">{photo.error ?? t('photos.failed')}</span>
                      {onRetry ? (
                        <button
                          type="button"
                          onClick={() => onRetry(photo.id)}
                          className="inline-flex h-9 items-center gap-1 rounded-pill bg-white px-3 text-[0.75rem] font-bold text-[#0a1929]"
                        >
                          <RotateCw aria-hidden className="size-3.5" />
                          {t('photos.retry')}
                        </button>
                      ) : null}
                    </div>
                  ) : photo.status === 'done' ? (
                    <span className="absolute bottom-1.5 left-1.5 grid size-6 place-items-center rounded-full bg-[#10b981] text-white shadow">
                      <Check aria-hidden className="size-3.5" strokeWidth={3} />
                    </span>
                  ) : null}
                  {onRemove ? (
                    <button
                      type="button"
                      onClick={() => onRemove(photo.id)}
                      aria-label={t('photos.remove', { n: index + 1 })}
                      className="absolute top-0 right-0 grid size-11 place-items-center"
                    >
                      <span className="grid size-7 place-items-center rounded-full bg-[rgb(5_11_20/0.7)] text-white backdrop-blur transition-colors group-hover/photo:bg-[rgb(5_11_20/0.85)]">
                        <X aria-hidden className="size-4" strokeWidth={2.6} />
                      </span>
                    </button>
                  ) : null}
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
          {!full ? buttons : null}
        </>
      )}
    </div>
  );
}

/**
 * Keeps a list of PhotoItems for picked Files, with object URLs that are revoked on removal
 * and unmount. Pair it with PhotoPicker and update progress from your upload code.
 */
export function usePhotoItems(initial: PhotoItem[] = []) {
  const [photos, setPhotos] = useState<PhotoItem[]>(initial);
  const urls = useRef(new Set<string>());

  useEffect(() => {
    const set = urls.current;
    return () => {
      set.forEach((url) => URL.revokeObjectURL(url));
      set.clear();
    };
  }, []);

  const addFiles = useCallback((files: File[]): PhotoItem[] => {
    const items = files.map((file) => {
      const url = URL.createObjectURL(file);
      urls.current.add(url);
      const id = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
      return { id, url, file, name: file.name, status: 'pending' as const, progress: 0 };
    });
    setPhotos((list) => [...list, ...items]);
    return items;
  }, []);

  const remove = useCallback((id: string) => {
    setPhotos((list) => {
      const item = list.find((p) => p.id === id);
      if (item && urls.current.has(item.url)) {
        URL.revokeObjectURL(item.url);
        urls.current.delete(item.url);
      }
      return list.filter((p) => p.id !== id);
    });
  }, []);

  const update = useCallback((id: string, patch: Partial<PhotoItem>) => {
    setPhotos((list) => list.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  }, []);

  return { photos, setPhotos, addFiles, remove, update };
}
