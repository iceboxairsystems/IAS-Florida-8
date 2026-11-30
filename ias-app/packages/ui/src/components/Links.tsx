import { useMemo, type AnchorHTMLAttributes, type ReactNode } from 'react';
import { MapPin, Navigation, Phone } from 'lucide-react';
import { formatUsPhone } from '@ias/shared';
import { cn } from '../lib/cn';
import { useT } from '../providers/I18nProvider';
import { buttonClasses, type ButtonSize, type ButtonVariant } from './Button';

const linkClass =
  'inline-flex items-center gap-1.5 rounded-xs font-semibold text-primary underline-offset-4 decoration-primary/40 hover:underline [&_svg]:size-4 [&_svg]:shrink-0';

/* ─────────────────────────── PhoneLink ─────────────────────────── */

export interface PhoneLinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  /** E.164: +13055551234 */
  phone: string;
  /** "link" (inline) or "button" (big tap target for technicians). */
  variant?: 'link' | 'button';
  buttonVariant?: ButtonVariant;
  size?: ButtonSize;
  showIcon?: boolean;
  children?: ReactNode;
}

/** tel: link with the number formatted "(305) 555-1234". */
export function PhoneLink({
  phone,
  variant = 'link',
  buttonVariant = 'secondary',
  size = 'md',
  showIcon = true,
  className,
  children,
  ...props
}: PhoneLinkProps) {
  const t = useT();
  const formatted = formatUsPhone(phone);
  return (
    <a
      href={`tel:${phone.replace(/[^\d+]/g, '')}`}
      aria-label={children ? undefined : t('ui.call', { phone: formatted })}
      className={cn(variant === 'button' ? buttonClasses({ variant: buttonVariant, size }) : linkClass, 'tabular-nums', className)}
      {...props}
    >
      {showIcon ? <Phone aria-hidden /> : null}
      {children ?? formatted}
    </a>
  );
}

/* ─────────────────────────── AddressLink ─────────────────────────── */

export interface PostalAddress {
  line1: string;
  line2?: string | null;
  city: string;
  state?: string;
  zip?: string;
}

export type MapsProvider = 'auto' | 'apple' | 'google';

export function addressToString(address: string | PostalAddress): string {
  if (typeof address === 'string') return address;
  const cityLine = [address.city, [address.state ?? 'FL', address.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return [address.line1, address.line2, cityLine].filter(Boolean).join(', ');
}

function isAppleDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod|Macintosh/.test(ua) && !/Android/.test(ua);
}

/** Maps URL: Apple Maps on Apple devices, Google Maps elsewhere. `directions` opens turn-by-turn. */
export function mapsUrl(address: string | PostalAddress, provider: MapsProvider = 'auto', directions = false): string {
  const q = encodeURIComponent(addressToString(address));
  const apple = provider === 'apple' || (provider === 'auto' && isAppleDevice());
  if (apple) return directions ? `https://maps.apple.com/?daddr=${q}` : `https://maps.apple.com/?q=${q}`;
  return directions
    ? `https://www.google.com/maps/dir/?api=1&destination=${q}`
    : `https://www.google.com/maps/search/?api=1&query=${q}`;
}

export interface AddressLinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  address: string | PostalAddress;
  provider?: MapsProvider;
  /** Open driving directions instead of a pin. */
  directions?: boolean;
  /** Street on one line, city on the next. */
  multiline?: boolean;
  variant?: 'link' | 'button';
  buttonVariant?: ButtonVariant;
  showIcon?: boolean;
  children?: ReactNode;
}

/** Address that opens Apple Maps / Google Maps in a new tab (or the Maps app on phones). */
export function AddressLink({
  address,
  provider = 'auto',
  directions,
  multiline,
  variant = 'link',
  buttonVariant = 'secondary',
  showIcon = true,
  className,
  children,
  ...props
}: AddressLinkProps) {
  const t = useT();
  const text = addressToString(address);
  const href = useMemo(() => mapsUrl(address, provider, directions), [address, provider, directions]);
  const lines =
    multiline && typeof address !== 'string' ? (
      <span className="flex flex-col leading-snug">
        <span>{[address.line1, address.line2].filter(Boolean).join(', ')}</span>
        <span className="font-normal text-muted">
          {address.city}, {address.state ?? 'FL'} {address.zip}
        </span>
      </span>
    ) : (
      <span className="text-left">{text}</span>
    );
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={children ? undefined : t('ui.openInMaps', { address: text })}
      className={cn(variant === 'button' ? buttonClasses({ variant: buttonVariant }) : cn(linkClass, 'items-start'), className)}
      {...props}
    >
      {showIcon ? directions ? <Navigation aria-hidden className={variant === 'link' ? 'mt-0.5' : ''} /> : <MapPin aria-hidden className={variant === 'link' ? 'mt-0.5' : ''} /> : null}
      {children ?? lines}
    </a>
  );
}
