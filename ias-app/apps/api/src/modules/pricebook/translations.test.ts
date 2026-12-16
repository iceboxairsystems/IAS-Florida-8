/**
 * Guards for the Spanish texts of the Housecall price book
 * (src/db/seed-data/housecall/translations.json). The file is written by hand,
 * so these checks catch what a reviewer would otherwise miss: a duplicate
 * Spanish name (two items the staff could not tell apart in the picker), an
 * item left without a name, an English sentence left in a description, a price
 * written into a text, or a formatting change that would make every later diff
 * unreadable. The English exports hold the company's costs and are not in the
 * repository, so this test needs only the JSON file.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { tidyText } from './housecall';
import { parseHousecallTranslations } from './seed';

const FILE = path.resolve(import.meta.dirname, '../../db/seed-data/housecall/translations.json');

interface TranslationItem {
  en: string;
  name: string;
  description?: string;
}

interface TranslationsFile {
  note: string;
  reviewedByBusiness: boolean;
  items: Record<string, TranslationItem>;
}

const raw = readFileSync(FILE, 'utf8');
const file = JSON.parse(raw) as TranslationsFile;
const entries = Object.entries(file.items);

/** Names compared without case, accents and repeated spaces, so "Relé" and "Rele" count as the same name. */
function normalizeName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** English sentence openers that mean a description was copied instead of translated. */
const ENGLISH_OPENER =
  /^(Replace|Replaces|Install|Installs|Includes|Include|Quote|Per|Standard|For|With|Our|We|The|Restore|Keep|Ensure|Improve|Maintain|Shuts|Runs|Used)\b/;
/** English function words never appear in Spanish text (brand and model names do not use them). */
const ENGLISH_WORD = /\b(the|and|with|for|of)\b/;
/** Prices never go in the texts: they live in the price book and change in the app. */
const PRICE = /\$|\d\s*(USD|dólares|dolares)\b|\bUSD\b/i;
const URL = /https?:\/\//i;
const HOUSECALL_UUID = /^(olit|pbmat)_[0-9a-f]{32}$/;

describe('translations.json', () => {
  it('has the structure the importer reads, and nothing else', () => {
    expect(typeof file.note).toBe('string');
    expect(file.note.trim()).not.toBe('');
    expect(typeof file.reviewedByBusiness).toBe('boolean');
    expect(Object.keys(file).sort()).toEqual(['items', 'note', 'reviewedByBusiness']);
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.some(([uuid]) => uuid.startsWith('olit_'))).toBe(true);
    expect(entries.some(([uuid]) => uuid.startsWith('pbmat_'))).toBe(true);

    for (const [uuid, item] of entries) {
      expect(uuid, uuid).toMatch(HOUSECALL_UUID);
      const keys = Object.keys(item);
      expect(keys, uuid).toEqual(keys.length === 2 ? ['en', 'name'] : ['en', 'name', 'description']);
      for (const key of keys as (keyof TranslationItem)[]) {
        const value = item[key];
        expect(typeof value, `${uuid}.${key}`).toBe('string');
        expect(value, `${uuid}.${key}`).toBe(value!.trim());
        expect(value, `${uuid}.${key}`).not.toBe('');
      }
      expect(item.en, uuid).not.toMatch(/\n/);
      expect(item.name, uuid).not.toMatch(/\n/);
      if (item.description) expect(tidyText(item.description), uuid).toBe(item.description);
    }

    const parsed = parseHousecallTranslations(raw);
    expect(parsed.error).toBeNull();
    expect(Object.keys(parsed.translations)).toHaveLength(entries.length);
  });

  it('is stored exactly as JSON.stringify writes it: stable key order, two-space indent, UTF-8 accents', () => {
    expect(JSON.stringify(file, null, 2) + '\n').toBe(raw);
    expect(raw).not.toMatch(/\\u[0-9a-fA-F]{4}/);
    expect(raw).toMatch(/[áéíóúñ]/);
  });

  it('gives every item a Spanish name, and every service a Spanish description', () => {
    const unnamed = entries.filter(([, item]) => item.en.trim() !== '' && (item.name ?? '').trim() === '');
    expect(unnamed.map(([uuid]) => uuid)).toEqual([]);
    const servicesWithoutDescription = entries.filter(([uuid, item]) => uuid.startsWith('olit_') && !item.description);
    expect(servicesWithoutDescription.map(([, item]) => item.en)).toEqual([]);
  });

  it('never repeats a Spanish name: two items the staff cannot tell apart', () => {
    const byName = new Map<string, string[]>();
    for (const [, item] of entries) {
      const key = normalizeName(item.name);
      byName.set(key, [...(byName.get(key) ?? []), item.en]);
    }
    const duplicates = [...byName.entries()].filter(([, english]) => english.length > 1);
    expect(duplicates).toEqual([]);
  });

  it('keeps English boilerplate, links and prices out of the Spanish texts', () => {
    const problems: string[] = [];
    for (const [uuid, item] of entries) {
      const texts = [item.name, ...(item.description ? [item.description] : [])];
      if (item.description && ENGLISH_OPENER.test(item.description)) problems.push(`${uuid}: English opener "${item.description.slice(0, 40)}"`);
      for (const text of texts) {
        if (ENGLISH_WORD.test(text)) problems.push(`${uuid}: English word in "${text.slice(0, 60)}"`);
        if (PRICE.test(text)) problems.push(`${uuid}: price in "${text.slice(0, 60)}"`);
        if (URL.test(text)) problems.push(`${uuid}: link in "${text.slice(0, 60)}"`);
      }
    }
    expect(problems).toEqual([]);
  });
});
