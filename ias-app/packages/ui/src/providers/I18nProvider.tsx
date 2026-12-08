import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { LANGUAGES, type Language } from '@ias/shared';
import { createTranslator, LOCALES, type Dictionaries, type Dictionary, type TFunction } from '../i18n/translate';
import { readStorage, writeStorage } from '../lib/storage';

export interface I18nContextValue {
  language: Language;
  /** BCP 47 locale for Intl ("en-US" / "es-US"). */
  locale: string;
  setLanguage: (language: Language) => void;
  t: TFunction;
}

const defaultValue: I18nContextValue = {
  language: 'en',
  locale: LOCALES.en,
  setLanguage: () => {},
  t: createTranslator('en'),
};

const I18nContext = createContext<I18nContextValue>(defaultValue);

export interface I18nProviderProps {
  children: ReactNode;
  /** App dictionaries. The package's own strings are always available as a fallback. */
  dictionaries?: Dictionaries | { en: Dictionary; es: Dictionary };
  /** Used when nothing is stored yet. Defaults to the browser language (es* → Spanish). */
  defaultLanguage?: Language;
  /** Controlled language (e.g. from the signed-in user's profile). */
  language?: Language;
  onLanguageChange?: (language: Language) => void;
  /** localStorage key. Set to null to disable persistence. */
  storageKey?: string | null;
}

function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && (LANGUAGES as readonly string[]).includes(value);
}

/**
 * The apps open in English unless the person chose Spanish (saved choice) or
 * their profile says so: the owner decided English is the default everywhere,
 * whatever the device language is.
 */
function detectLanguage(): Language {
  return 'en';
}

export function I18nProvider({
  children,
  dictionaries,
  defaultLanguage,
  language: controlled,
  onLanguageChange,
  storageKey = 'ias.language',
}: I18nProviderProps) {
  const [inner, setInner] = useState<Language>(() => {
    const stored = storageKey ? readStorage(storageKey) : null;
    if (isLanguage(stored)) return stored;
    return defaultLanguage ?? detectLanguage();
  });
  const language = controlled ?? inner;

  const setLanguage = useCallback(
    (next: Language) => {
      if (controlled === undefined) setInner(next);
      if (storageKey) writeStorage(storageKey, next);
      onLanguageChange?.(next);
    },
    [controlled, storageKey, onLanguageChange],
  );

  useEffect(() => {
    if (typeof document !== 'undefined') document.documentElement.lang = language;
  }, [language]);

  const value = useMemo<I18nContextValue>(
    () => ({ language, locale: LOCALES[language], setLanguage, t: createTranslator(language, dictionaries) }),
    [language, setLanguage, dictionaries],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/** Language, locale, setter and translator. Works without a provider (English, package strings only). */
export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

/**
 * Translator typed with the app's keys:
 *   const t = useT<AppKey>();  t('jobs.title')  t('jobs.count', { count: 3 })
 */
export function useT<K extends string = string>(): TFunction<K> {
  return useContext(I18nContext).t as TFunction<K>;
}

/** Current language. */
export function useLanguage(): [Language, (language: Language) => void] {
  const { language, setLanguage } = useContext(I18nContext);
  return [language, setLanguage];
}
