/**
 * Office-app dictionaries, one file per area. The feature areas owned by the
 * technician-app agent (field, estimates, payments) bring their own and are
 * merged in main.tsx (kept out of here to avoid import cycles).
 */
import { useI18n, useT, type Dictionary } from '@ias/ui';
import { auth } from './auth';
import { common } from './common';
import { office } from './office';
import { customers } from './customers';
import { money } from './money';
import { admin } from './admin';

const PARTS = [common, auth, office, customers, money, admin] as const;

export type AppKey =
  | keyof typeof common.en
  | keyof typeof auth.en
  | keyof typeof office.en
  | keyof typeof customers.en
  | keyof typeof money.en
  | keyof typeof admin.en;

/** Merges several { en, es } dictionaries (later ones win on duplicate keys). */
export function mergeDictionaries(
  ...parts: ReadonlyArray<{ en: Dictionary; es: Partial<Dictionary> }>
): { en: Dictionary; es: Dictionary } {
  const en: Dictionary = {};
  const es: Dictionary = {};
  for (const part of parts) {
    Object.assign(en, part.en);
    for (const [key, value] of Object.entries(part.es)) if (value !== undefined) es[key] = value;
  }
  return { en, es };
}

export const officeDictionaries = mergeDictionaries(...PARTS);

export const useAppT = () => useT<AppKey>();

/** Base keys that have ".one" and ".other" forms. */
export type PluralKey = { [K in AppKey]: K extends `${infer B}.one` ? B : never }[AppKey];

/** Picks "<key>.one" or "<key>.other" for a count and fills {count}. */
export function usePlural() {
  const t = useAppT();
  return (key: PluralKey, count: number, vars: Record<string, string | number> = {}) =>
    t(`${key}.${count === 1 ? 'one' : 'other'}` as AppKey, { count, ...vars });
}

/** Picks the right language from a { en, es } pair (labels that come from @ias/shared). */
export function useLocalized() {
  const { language } = useI18n();
  return <T,>(value: Record<'en' | 'es', T>): T => value[language];
}

/** Billing interval label ("month", "quarter", "year"); unknown values are shown as they come. */
export function useIntervalLabel() {
  const t = useAppT();
  return (value: string) => (value === 'month' || value === 'quarter' || value === 'year' ? t(`interval.${value}`) : value);
}
