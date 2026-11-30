import type { ReactNode } from 'react';
import { MotionConfig } from 'motion/react';
import type { Language } from '@ias/shared';
import { ThemeProvider, type Theme } from './ThemeProvider';
import { I18nProvider } from './I18nProvider';
import { ToastProvider } from '../components/Toast';
import type { Dictionaries, Dictionary } from '../i18n/translate';

export interface UiProviderProps {
  children: ReactNode;
  /** App dictionaries ({ en, es }). */
  dictionaries?: Dictionaries | { en: Dictionary; es: Dictionary };
  defaultTheme?: Theme;
  defaultLanguage?: Language;
  /** Controlled language, e.g. from the signed-in profile. */
  language?: Language;
  onLanguageChange?: (language: Language) => void;
}

/**
 * Everything @ias/ui needs, in one wrapper: theme (dark/sol), i18n (en/es),
 * toasts and motion that honors "reduce motion".
 */
export function UiProvider({
  children,
  dictionaries,
  defaultTheme = 'dark',
  defaultLanguage,
  language,
  onLanguageChange,
}: UiProviderProps) {
  return (
    <ThemeProvider defaultTheme={defaultTheme}>
      <I18nProvider
        dictionaries={dictionaries}
        defaultLanguage={defaultLanguage}
        language={language}
        onLanguageChange={onLanguageChange}
      >
        <MotionConfig reducedMotion="user">
          <ToastProvider>{children}</ToastProvider>
        </MotionConfig>
      </I18nProvider>
    </ThemeProvider>
  );
}
