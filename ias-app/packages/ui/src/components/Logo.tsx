import { useId } from 'react';
import { cn } from '../lib/cn';

/*
 * The official IAS Florida logo is still pending (see docs/ESPECIFICACION.md §10).
 * To swap it: replace <LogoMark /> below with the official SVG, or pass `src` to <Logo />
 * with the official image. Every app screen uses <Logo />, so it changes everywhere.
 */

export interface LogoMarkProps {
  size?: number;
  className?: string;
  /** Accessible name when shown alone. */
  title?: string;
}

/** Snowflake in a navy tile with a small sunset sun: ice + Florida. */
export function LogoMark({ size = 40, className, title }: LogoMarkProps) {
  const id = useId().replace(/:/g, '');
  const arms = [0, 60, 120, 180, 240, 300];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      className={cn('shrink-0', className)}
    >
      <defs>
        <linearGradient id={`${id}-tile`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#12304d" />
          <stop offset="0.55" stopColor="#0a1929" />
          <stop offset="1" stopColor="#050b14" />
        </linearGradient>
        <linearGradient id={`${id}-edge`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7dd3fc" stopOpacity="0.85" />
          <stop offset="0.5" stopColor="#7dd3fc" stopOpacity="0.1" />
          <stop offset="1" stopColor="#fb923c" stopOpacity="0.7" />
        </linearGradient>
        <linearGradient id={`${id}-ice`} x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0" stopColor="#f0f9ff" />
          <stop offset="0.5" stopColor="#7dd3fc" />
          <stop offset="1" stopColor="#0ea5e9" />
        </linearGradient>
        <radialGradient id={`${id}-sun`} cx="0.35" cy="0.35" r="0.75">
          <stop offset="0" stopColor="#fed7aa" />
          <stop offset="0.5" stopColor="#fb923c" />
          <stop offset="1" stopColor="#f97316" />
        </radialGradient>
        <radialGradient id={`${id}-glow`} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#7dd3fc" stopOpacity="0.35" />
          <stop offset="1" stopColor="#7dd3fc" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect x="0.75" y="0.75" width="46.5" height="46.5" rx="13" fill={`url(#${id}-tile)`} />
      <rect x="0.75" y="0.75" width="46.5" height="46.5" rx="13" fill="none" stroke={`url(#${id}-edge)`} strokeWidth="1.5" />
      <circle cx="24" cy="25" r="16" fill={`url(#${id}-glow)`} />
      <g
        stroke={`url(#${id}-ice)`}
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
        transform="translate(0 1)"
      >
        {arms.map((deg) => (
          <g key={deg} transform={`rotate(${deg} 24 24)`}>
            <path d="M24 24V11.2" />
            <path d="M20.6 13.4 24 16.2l3.4-2.8" />
            <path d="M21.8 18.4 24 20.1l2.2-1.7" />
          </g>
        ))}
        <circle cx="24" cy="24" r="2.2" fill="#f0f9ff" stroke="none" />
      </g>
      <circle cx="37.2" cy="10.8" r="4.2" fill={`url(#${id}-sun)`} />
      <circle cx="37.2" cy="10.8" r="6.2" fill="none" stroke="#fb923c" strokeOpacity="0.35" strokeWidth="1" />
    </svg>
  );
}

export interface LogoProps {
  variant?: 'full' | 'mark' | 'wordmark';
  size?: 'sm' | 'md' | 'lg';
  /** Small line under "IAS". Default "FLORIDA". */
  tagline?: string;
  /** Product chip after the wordmark, e.g. "Team". */
  product?: string;
  /** Official logo image URL: replaces the drawn mark + wordmark. */
  src?: string;
  className?: string;
}

const markSize = { sm: 32, md: 40, lg: 52 };
const nameSize = { sm: 'text-[1.25rem]', md: 'text-[1.5rem]', lg: 'text-[2rem]' };

/** "IAS Florida" logo: snowflake mark + Fraunces wordmark. */
export function Logo({ variant = 'full', size = 'md', tagline = 'FLORIDA', product, src, className }: LogoProps) {
  if (src) {
    return <img src={src} alt="IAS Florida" className={cn('w-auto', className)} style={{ height: markSize[size] }} />;
  }
  if (variant === 'mark') return <LogoMark size={markSize[size]} title="IAS Florida" className={className} />;
  return (
    <span className={cn('inline-flex items-center gap-3', className)} aria-label="IAS Florida" role="img">
      {variant === 'full' ? <LogoMark size={markSize[size]} /> : null}
      <span aria-hidden className="flex flex-col leading-none">
        <span className="flex items-center gap-2">
          <b className={cn('font-display font-semibold tracking-[-0.03em] text-fg', nameSize[size])}>IAS</b>
          {product ? (
            <span className="rounded-pill border border-accent/40 bg-accent/12 px-1.5 py-0.5 text-[0.625rem] font-bold tracking-[0.12em] text-accent uppercase">
              {product}
            </span>
          ) : null}
        </span>
        <small className="mt-1 font-mono text-[0.625rem] tracking-[0.34em] text-primary/85">{tagline}</small>
      </span>
    </span>
  );
}
