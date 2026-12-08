import { cn } from '../lib/cn';
import { useTheme } from '../providers/ThemeProvider';
import { DEFAULT_TAGLINE, IasLogo, IasMark, IasWordmark } from '../brand/ias-logo';
import type { LogoMode } from '../brand/ias-logo-svg';

/*
 * The official IAS Florida logo (docs/brand/logo-official.jpg): cyan eight-arm
 * asterisk, thin orange bar, "IAS" over "FLORIDA LLC". Drawn from
 * src/brand (vector, outlined Manrope), so it is crisp at every size.
 * The color mode follows the theme: white "IAS" in dark, navy in sol.
 */

function themeMode(mode: LogoMode | undefined, theme: string): LogoMode {
  return mode ?? (theme === 'sol' ? 'onLight' : 'onDark');
}

export interface LogoMarkProps {
  size?: number;
  className?: string;
  /** Accessible name when shown alone. */
  title?: string;
  /** Force a color mode (default: from the theme). `mono` + `color` for one-color print. */
  mode?: LogoMode;
  color?: string;
}

/** The cyan asterisk mark alone. */
export function LogoMark({ size = 40, className, title, mode, color }: LogoMarkProps) {
  const { theme } = useTheme();
  return (
    <IasMark
      size={size}
      mode={themeMode(mode, theme)}
      color={color}
      className={className}
      title={title}
    />
  );
}

export interface LogoProps {
  variant?: 'full' | 'mark' | 'wordmark';
  size?: 'sm' | 'md' | 'lg';
  /** Second line under "IAS". Default "FLORIDA LLC". */
  tagline?: string;
  /** Product chip after the logo, e.g. "Team". */
  product?: string;
  /** Logo image URL: replaces the drawn logo. */
  src?: string;
  className?: string;
  /** Force a color mode (default: from the theme). */
  mode?: LogoMode;
  color?: string;
}

const markSize = { sm: 32, md: 40, lg: 52 };

/** "IAS Florida" logo: mark + bar + wordmark (≈ 3.5 × as wide as tall). */
export function Logo({
  variant = 'full',
  size = 'md',
  tagline = DEFAULT_TAGLINE,
  product,
  src,
  className,
  mode,
  color,
}: LogoProps) {
  const { theme } = useTheme();
  const m = themeMode(mode, theme);
  const height = markSize[size];
  const name = product ? `IAS Florida ${product}` : 'IAS Florida';
  if (src) {
    return <img src={src} alt={name} className={cn('w-auto', className)} style={{ height }} />;
  }
  if (variant === 'mark')
    return <IasMark size={height} mode={m} color={color} title={name} className={className} />;
  return (
    <span
      className={cn('inline-flex items-center gap-2.5', className)}
      aria-label={name}
      role="img"
    >
      {variant === 'full' ? (
        <IasLogo height={height} mode={m} color={color} tagline={tagline} />
      ) : (
        <IasWordmark height={height} mode={m} color={color} tagline={tagline} />
      )}
      {product ? (
        <span
          aria-hidden
          className="rounded-pill border border-accent/40 bg-accent/12 px-1.5 py-0.5 text-[0.625rem] font-bold tracking-[0.12em] text-accent uppercase"
        >
          {product}
        </span>
      ) : null}
    </span>
  );
}
