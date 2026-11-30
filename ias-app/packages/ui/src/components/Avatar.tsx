import { useState, type HTMLAttributes } from 'react';
import { cn } from '../lib/cn';
import { tileClass, type TileTone } from '../lib/tones';

export type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';
export type AvatarColor = TileTone;

const sizeClass: Record<AvatarSize, string> = {
  xs: 'size-6 text-[0.625rem]',
  sm: 'size-8 text-[0.75rem]',
  md: 'size-10 text-sm',
  lg: 'size-12 text-base',
  xl: 'size-16 text-xl',
};

const AVATAR_COLORS: AvatarColor[] = ['ice', 'sunset', 'mint', 'violet', 'gold', 'rose', 'indigo', 'slate'];

/** "María José López" → "ML". */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  const first = words[0]?.[0] ?? '';
  const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? '') : (words[0]?.[1] ?? '');
  return (first + last).toUpperCase();
}

/** Deterministic color for a name or id, so a technician always has the same color. */
export function avatarColor(seed: string): AvatarColor {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length] ?? 'ice';
}

export interface AvatarProps extends HTMLAttributes<HTMLSpanElement> {
  name: string;
  src?: string | null;
  size?: AvatarSize;
  /** Fixed color; default is derived from `colorSeed` or `name`. */
  color?: AvatarColor;
  colorSeed?: string;
  status?: 'online' | 'busy' | 'away' | 'offline';
  /** Decorative when the name is printed next to it. */
  decorative?: boolean;
}

const statusClass = {
  online: 'bg-success',
  busy: 'bg-accent',
  away: 'bg-warning',
  offline: 'bg-subtle',
};

export function Avatar({
  name,
  src,
  size = 'md',
  color,
  colorSeed,
  status,
  decorative,
  className,
  ...props
}: AvatarProps) {
  const [failed, setFailed] = useState(false);
  const tone = color ?? avatarColor(colorSeed ?? name);
  return (
    <span
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : name}
      aria-hidden={decorative || undefined}
      className={cn('relative inline-flex shrink-0 select-none', sizeClass[size], className)}
      {...props}
    >
      {src && !failed ? (
        <img
          src={src}
          alt=""
          onError={() => setFailed(true)}
          className="size-full rounded-full object-cover ring-1 ring-border"
        />
      ) : (
        <span
          className={cn(
            'grid size-full place-items-center rounded-full font-bold tracking-tight shadow-none!',
            tileClass[tone],
          )}
        >
          {initials(name)}
        </span>
      )}
      {status ? (
        <span
          aria-hidden
          className={cn(
            'absolute right-0 bottom-0 size-[28%] min-h-2 min-w-2 rounded-full ring-2 ring-bg',
            statusClass[status],
          )}
        />
      ) : null}
    </span>
  );
}

export interface AvatarGroupProps {
  people: { name: string; src?: string | null; color?: AvatarColor; id?: string }[];
  max?: number;
  size?: AvatarSize;
  className?: string;
}

export function AvatarGroup({ people, max = 3, size = 'sm', className }: AvatarGroupProps) {
  const shown = people.slice(0, max);
  const rest = people.length - shown.length;
  return (
    <span className={cn('inline-flex items-center', size === 'xs' ? '-space-x-1' : '-space-x-2', className)}>
      {shown.map((p) => (
        <Avatar
          key={p.id ?? p.name}
          name={p.name}
          src={p.src}
          color={p.color}
          colorSeed={p.id}
          size={size}
          className="rounded-full ring-2 ring-surface-1"
        />
      ))}
      {rest > 0 ? (
        <span
          className={cn(
            'grid place-items-center rounded-full bg-surface-3 font-semibold text-muted ring-2 ring-surface-1',
            sizeClass[size],
          )}
          aria-label={`+${rest}`}
        >
          +{rest}
        </span>
      ) : null}
    </span>
  );
}
