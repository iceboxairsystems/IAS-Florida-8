import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider, useI18n, useT } from '../providers/I18nProvider';
import { createTranslator, defineDictionaries, interpolate } from './translate';
import { uiStrings } from './strings';

const dictionaries = defineDictionaries({
  en: { 'jobs.title': 'Jobs', 'jobs.count': '{count} jobs for {name}', 'only.en': 'English only' },
  es: { 'jobs.title': 'Trabajos', 'jobs.count': '{count} trabajos para {name}', 'only.en': '' },
});
/* Simulate a Spanish string that hasn't been translated yet. */
const partial = { en: dictionaries.en, es: { 'jobs.title': 'Trabajos', 'jobs.count': '{count} trabajos para {name}' } };

describe('interpolate', () => {
  it('replaces {vars} and leaves unknown placeholders', () => {
    expect(interpolate('Hi {name}, {count} jobs', { name: 'Ana', count: 3 })).toBe('Hi Ana, 3 jobs');
    expect(interpolate('Hi {name} {missing}', { name: 'Ana' })).toBe('Hi Ana {missing}');
    expect(interpolate('No vars')).toBe('No vars');
    expect(interpolate('{n} = {n}', { n: 0 })).toBe('0 = 0');
  });
});

describe('createTranslator', () => {
  it('uses the current language', () => {
    expect(createTranslator('es', partial)('jobs.count', { count: 2, name: 'Carlos' })).toBe('2 trabajos para Carlos');
    expect(createTranslator('en', partial)('jobs.title')).toBe('Jobs');
  });

  it('falls back app[es] → app.en → ui[es] → ui.en → key', () => {
    const t = createTranslator('es', partial);
    expect(t('only.en')).toBe('English only');
    expect(t('ui.close')).toBe('Cerrar');
    /* Unknown keys are a type error; at runtime they fall back to the key itself. */
    expect((t as (key: string) => string)('does.not.exist')).toBe('does.not.exist');
  });

  it('lets apps override package strings', () => {
    const t = createTranslator('en', { en: { 'ui.close': 'Done' }, es: {} });
    expect(t('ui.close')).toBe('Done');
  });

  it('ships every package string in both languages', () => {
    const enKeys = Object.keys(uiStrings.en).sort();
    expect(Object.keys(uiStrings.es).sort()).toEqual(enKeys);
    for (const key of enKeys) expect(uiStrings.es[key as keyof typeof uiStrings.es]).not.toBe('');
  });
});

function Probe() {
  const t = useT<keyof typeof dictionaries.en>();
  const { language, setLanguage } = useI18n();
  return (
    <div>
      <p data-testid="title">{t('jobs.title')}</p>
      <p data-testid="count">{t('jobs.count', { count: 4, name: 'Ana' })}</p>
      <p data-testid="ui">{t('ui.retry')}</p>
      <button type="button" onClick={() => setLanguage(language === 'en' ? 'es' : 'en')}>
        toggle
      </button>
    </div>
  );
}

describe('I18nProvider', () => {
  it('translates, switches language, persists it and sets <html lang>', () => {
    render(
      <I18nProvider dictionaries={dictionaries} defaultLanguage="en">
        <Probe />
      </I18nProvider>,
    );
    expect(screen.getByTestId('title').textContent).toBe('Jobs');
    expect(screen.getByTestId('ui').textContent).toBe('Try again');
    act(() => {
      fireEvent.click(screen.getByText('toggle'));
    });
    expect(screen.getByTestId('title').textContent).toBe('Trabajos');
    expect(screen.getByTestId('count').textContent).toBe('4 trabajos para Ana');
    expect(screen.getByTestId('ui').textContent).toBe('Reintentar');
    expect(window.localStorage.getItem('ias.language')).toBe('es');
    expect(document.documentElement.lang).toBe('es');
  });

  it('restores the stored language', () => {
    window.localStorage.setItem('ias.language', 'es');
    render(
      <I18nProvider dictionaries={dictionaries} defaultLanguage="en">
        <Probe />
      </I18nProvider>,
    );
    expect(screen.getByTestId('title').textContent).toBe('Trabajos');
  });

  it('works without a provider (English package strings)', () => {
    function Bare() {
      return <span>{useT()('ui.close')}</span>;
    }
    render(<Bare />);
    expect(screen.getByText('Close')).toBeTruthy();
  });
});
