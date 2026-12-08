import { useId } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Moon, Sun } from 'lucide-react';
import { LANGUAGES, type Language } from '@ias/shared';
import { cn } from '../lib/cn';
import { useI18n } from '../providers/I18nProvider';
import { useTheme } from '../providers/ThemeProvider';
import { SegmentedControl } from './RadioCards';

export interface LanguageToggleProps {
  size?: 'sm' | 'md';
  className?: string;
}

/** EN / ES switch (persists through I18nProvider). */
export function LanguageToggle({ size = 'sm', className }: LanguageToggleProps) {
  const { language, setLanguage, t } = useI18n();
  const layoutId = useId();
  return (
    <div
      role="group"
      aria-label={t('language.label')}
      className={cn('inline-flex rounded-pill border border-border bg-surface-2/70 p-1 pointer-coarse:p-0.5', className)}
    >
      {LANGUAGES.map((lang: Language) => {
        const active = lang === language;
        return (
          <button
            key={lang}
            type="button"
            lang={lang}
            aria-pressed={active}
            aria-label={t(`language.${lang}`)}
            onClick={() => setLanguage(lang)}
            className={cn(
              'relative rounded-pill font-mono font-semibold tracking-[0.08em] uppercase transition-colors',
              // 44 px tap targets on touch screens (the pill grows with them); compact with a mouse.
              size === 'sm'
                ? 'h-8 px-3 text-[0.6875rem] pointer-coarse:h-11 pointer-coarse:min-w-11'
                : 'h-9 px-4 text-caption pointer-coarse:h-11 pointer-coarse:min-w-11',
              active ? 'text-primary-fg' : 'text-muted hover:text-fg',
            )}
          >
            {active ? (
              <motion.span
                layoutId={`lang-${layoutId}`}
                className="absolute inset-0 rounded-pill bg-primary"
                transition={{ type: 'spring', stiffness: 500, damping: 38 }}
              />
            ) : null}
            <span className="relative">{lang}</span>
          </button>
        );
      })}
    </div>
  );
}

export interface ThemeToggleProps {
  /** icon: one round button (moon/sun). segmented: "Dark | Sun" labels. */
  variant?: 'icon' | 'segmented';
  className?: string;
}

/** Dark ↔ Sol (sunlight high-contrast) switch. */
export function ThemeToggle({ variant = 'icon', className }: ThemeToggleProps) {
  const { theme, setTheme, toggleTheme } = useTheme();
  const { t } = useI18n();
  if (variant === 'segmented') {
    return (
      <SegmentedControl
        aria-label={t('theme.label')}
        size="sm"
        value={theme}
        onChange={setTheme}
        className={className}
        options={[
          { value: 'dark', label: t('theme.dark'), icon: Moon },
          { value: 'sol', label: t('theme.sol'), icon: Sun },
        ]}
      />
    );
  }
  const label = theme === 'dark' ? t('theme.toSol') : t('theme.toDark');
  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={label}
      title={label}
      className={cn(
        'relative grid size-11 place-items-center overflow-hidden rounded-full border border-border bg-surface-2/70 text-fg transition-colors hover:border-primary/50',
        className,
      )}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={theme}
          initial={{ y: 14, opacity: 0, rotate: -40 }}
          animate={{ y: 0, opacity: 1, rotate: 0 }}
          exit={{ y: -14, opacity: 0, rotate: 40 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className="grid place-items-center"
        >
          {theme === 'dark' ? (
            <Sun aria-hidden className="size-5 text-sunset" />
          ) : (
            <Moon aria-hidden className="size-5 text-primary" />
          )}
        </motion.span>
      </AnimatePresence>
    </button>
  );
}
