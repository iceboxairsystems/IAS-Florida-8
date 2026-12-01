/**
 * Stripe.js, loaded only on the screens that take a payment. The publishable
 * key comes from the API response, so test and live keys never get mixed up.
 */
import type { Appearance, Stripe, StripeElementLocale } from '@stripe/stripe-js';
// The "pure" entry doesn't inject Stripe.js on import: it loads only when a payment form opens.
import { loadStripe } from '@stripe/stripe-js/pure';
import type { Language } from '@ias/shared';

const cache = new Map<string, Promise<Stripe | null>>();

export function getStripe(publishableKey: string): Promise<Stripe | null> {
  let promise = cache.get(publishableKey);
  if (!promise) {
    promise = loadStripe(publishableKey).catch((error: unknown) => {
      cache.delete(publishableKey);
      throw error;
    });
    cache.set(publishableKey, promise);
  }
  return promise;
}

export function stripeLocale(language: Language): StripeElementLocale {
  return language === 'es' ? 'es' : 'en';
}

/** Payment Element styled like our fields, in both themes. */
export function stripeAppearance(theme: 'dark' | 'sol'): Appearance {
  const sol = theme === 'sol';
  return {
    theme: sol ? 'stripe' : 'night',
    variables: {
      colorPrimary: sol ? '#0369a1' : '#7dd3fc',
      colorBackground: sol ? '#ffffff' : '#0a1929',
      colorText: sol ? '#040a12' : '#f3f7fc',
      colorTextSecondary: sol ? '#2b3a4c' : '#a3b3c6',
      colorDanger: sol ? '#be123c' : '#fb7185',
      fontFamily: 'Manrope Variable, Manrope, system-ui, sans-serif',
      fontSizeBase: '16px',
      borderRadius: '14px',
      spacingUnit: '4px',
    },
    rules: {
      '.Input': { border: `1px solid ${sol ? '#7b8ca2' : '#506a87'}`, padding: '13px 14px', boxShadow: 'none' },
      '.Input:focus': { border: `1px solid ${sol ? '#0b5cad' : '#7dd3fc'}`, boxShadow: `0 0 0 3px ${sol ? 'rgba(11,92,173,0.25)' : 'rgba(125,211,252,0.25)'}` },
      '.Tab': { border: `1px solid ${sol ? '#c5d0dc' : 'rgba(125,211,252,0.12)'}` },
      '.Label': { fontWeight: '600' },
    },
  };
}

/** Where Stripe sends people back after a bank or 3-D Secure page. */
export function returnUrl(path: string): string {
  return new URL(path, window.location.origin).toString();
}
