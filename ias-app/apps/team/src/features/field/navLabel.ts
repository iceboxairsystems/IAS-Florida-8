import { createTranslator, type Dictionary } from '@ias/ui';
import type { Language } from '@ias/shared';

/** The app's current language, as the UI provider stores it (it writes before re-rendering). */
function currentLanguage(): Language {
  try {
    const stored = window.localStorage.getItem('ias.language');
    if (stored === 'en' || stored === 'es') return stored;
  } catch {
    /* storage unavailable */
  }
  if (typeof document !== 'undefined' && document.documentElement.lang.startsWith('es'))
    return 'es';
  if (typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('es'))
    return 'es';
  return 'en';
}

/**
 * Nav entries are exported as static objects, but their labels must follow
 * the language toggle. A getter translates the label each time the shell
 * renders the navigation.
 */
export function liveLabel<T extends object>(
  item: T,
  key: string,
  dictionaries: { en: Dictionary; es: Partial<Dictionary> },
): T & { label: string } {
  return Object.defineProperty(item, 'label', {
    enumerable: true,
    configurable: true,
    get: () =>
      createTranslator(currentLanguage(), dictionaries as { en: Dictionary; es: Dictionary })(key),
  }) as T & { label: string };
}
