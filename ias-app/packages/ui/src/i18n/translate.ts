import type { Language } from '@ias/shared';
import { uiStrings, type UiStringKey } from './strings';

export type { Language };

/** Values for `{name}` placeholders. */
export type TranslateVars = Record<string, string | number>;

/** A flat dictionary: key → template with `{var}` placeholders. */
export type Dictionary = Record<string, string>;

/**
 * Dictionaries for both languages. English is the source of truth; Spanish must
 * define the same keys (use `defineDictionaries` to have TypeScript check it).
 */
export interface Dictionaries<K extends string = string> {
  en: Record<K, string>;
  es: Partial<Record<K, string>>;
}

export type TFunction<K extends string = string> = (key: K | UiStringKey, vars?: TranslateVars) => string;

/**
 * Declares an app's dictionaries with type checking: `es` must have every key of `en`.
 *
 *   export const dictionaries = defineDictionaries({ en: { 'jobs.title': 'Jobs' }, es: { 'jobs.title': 'Trabajos' } });
 *   export type AppKey = keyof typeof dictionaries.en;
 */
export function defineDictionaries<const E extends Dictionary>(dictionaries: {
  en: E;
  es: { [K in keyof E]: string };
}): { en: E; es: { [K in keyof E]: string } } {
  return dictionaries;
}

/** Replaces `{name}` with `vars.name`. Unknown placeholders are left untouched. */
export function interpolate(template: string, vars?: TranslateVars): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = vars[name];
    return value === undefined ? match : String(value);
  });
}

/**
 * Builds a translator. Lookup order:
 * app[lang] → app.en → ui[lang] → ui.en → the key itself.
 */
export function createTranslator<K extends string = string>(
  language: Language,
  dictionaries?: Dictionaries<K> | { en: Dictionary; es: Dictionary },
): TFunction<K> {
  const app = dictionaries as { en: Dictionary; es: Partial<Dictionary> } | undefined;
  const ui = uiStrings as { en: Dictionary; es: Dictionary };
  return (key, vars) => {
    const template = app?.[language]?.[key] ?? app?.en[key] ?? ui[language][key] ?? ui.en[key] ?? key;
    return interpolate(template, vars);
  };
}

export const LOCALES: Record<Language, string> = { en: 'en-US', es: 'es-US' };
