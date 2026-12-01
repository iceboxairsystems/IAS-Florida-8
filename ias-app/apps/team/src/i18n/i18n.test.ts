import { describe, expect, it } from 'vitest';
import { officeDictionaries } from './index';

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('office dictionaries', () => {
  it('have every English key in Spanish, with no empty strings', () => {
    const en = Object.keys(officeDictionaries.en);
    const es = Object.keys(officeDictionaries.es);
    expect(es.sort()).toEqual(en.sort());
    for (const [key, value] of Object.entries(officeDictionaries.es)) {
      if (key.endsWith('placeholder')) continue;
      expect(value.trim(), key).not.toBe('');
    }
  });

  it('use the same {placeholders} in both languages', () => {
    for (const [key, value] of Object.entries(officeDictionaries.en)) {
      expect(placeholders(officeDictionaries.es[key] ?? ''), key).toEqual(placeholders(value));
    }
  });

  it('define both plural forms together', () => {
    const keys = Object.keys(officeDictionaries.en);
    for (const key of keys.filter((k) => k.endsWith('.one'))) expect(keys, key).toContain(key.replace(/\.one$/, '.other'));
  });
});
