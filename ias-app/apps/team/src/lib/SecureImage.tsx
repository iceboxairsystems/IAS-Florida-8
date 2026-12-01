import { useState, type ImgHTMLAttributes } from 'react';
import { ImageOff } from 'lucide-react';
import { Skeleton, cn } from '@ias/ui';
import { useSignedUrl } from './signedUrls';

type ImgProps = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'alt' | 'onError'>;

/**
 * A job photo through a short-lived signed link (works in the browser and in
 * the iPhone/Android app alike). Shows a skeleton while the link loads, asks
 * for a new link once if the image fails (an expired link), then an icon.
 */
export function SecureImage({
  id,
  size,
  alt,
  className,
  ...img
}: ImgProps & { id: string; size: 'thumb' | 'full'; alt: string }) {
  const { url, failed, renew } = useSignedUrl({ kind: 'attachment', id, size });
  const [errors, setErrors] = useState(0);
  if (failed || errors > 1)
    return (
      <span className={cn('grid place-items-center bg-surface-2 text-subtle', className)}>
        <ImageOff aria-hidden className="size-6" />
      </span>
    );
  if (!url) return <Skeleton className={className} />;
  return (
    <img
      loading="lazy"
      decoding="async"
      {...img}
      src={url}
      alt={alt}
      className={className}
      onError={() => {
        setErrors((n) => n + 1);
        if (errors === 0) renew();
      }}
    />
  );
}
