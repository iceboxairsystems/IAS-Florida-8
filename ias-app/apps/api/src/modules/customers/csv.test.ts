import { describe, expect, it } from 'vitest';
import { CsvParseError, detectDelimiter, parseCsv, parseCsvRecords } from './csv';

describe('parseCsv (RFC 4180)', () => {
  it('parses simple rows with LF and CRLF line endings', () => {
    expect(parseCsv('a,b,c\n1,2,3\n')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ]);
    expect(parseCsv('a,b\r\n1,2\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(parseCsv('a,b\r1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('handles a last record without a trailing line break', () => {
    expect(parseCsv('a,b\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('keeps empty fields, including trailing ones', () => {
    expect(parseCsv('a,,c,\n,,,')).toEqual([
      ['a', '', 'c', ''],
      ['', '', '', ''],
    ]);
    expect(parseCsv('""')).toEqual([['']]);
    expect(parseCsv('a,""\n')).toEqual([['a', '']]);
  });

  it('parses quoted fields with commas, doubled quotes and line breaks', () => {
    const csv =
      'name,notes\n"Gonzalez, Maria","Said ""call first""\nGate code on file"\r\nNext,row\n';
    expect(parseCsv(csv)).toEqual([
      ['name', 'notes'],
      ['Gonzalez, Maria', 'Said "call first"\nGate code on file'],
      ['Next', 'row'],
    ]);
  });

  it('keeps CRLF inside quoted fields as-is', () => {
    expect(parseCsv('"a\r\nb",c\r\n')).toEqual([['a\r\nb', 'c']]);
  });

  it('reports the line where each record starts', () => {
    const records = parseCsvRecords('h1,h2\n"multi\nline",x\nlast,y\n');
    expect(records.map((r) => r.line)).toEqual([1, 2, 4]);
  });

  it('ignores a UTF-8 byte order mark and keeps accents', () => {
    expect(parseCsv('﻿Nombre,Ciudad\nJosé,Miami\n')).toEqual([
      ['Nombre', 'Ciudad'],
      ['José', 'Miami'],
    ]);
  });

  it('keeps whitespace inside fields (trimming is up to the caller)', () => {
    expect(parseCsv(' a , b ')).toEqual([[' a ', ' b ']]);
  });

  it('is lenient with stray quotes like spreadsheets are', () => {
    expect(parseCsv('5" pipe,x\n')).toEqual([['5" pipe', 'x']]);
    expect(parseCsv('"abc"def,x\n')).toEqual([['abcdef', 'x']]);
  });

  it('turns blank lines into a single empty field', () => {
    expect(parseCsv('a\n\nb\n')).toEqual([['a'], [''], ['b']]);
  });

  it('returns nothing for empty input', () => {
    expect(parseCsv('')).toEqual([]);
  });

  it('fails on an unterminated quoted field with its line number', () => {
    expect(() => parseCsv('a,b\nc,"never closed\nmore')).toThrow(CsvParseError);
    try {
      parseCsv('a,b\nc,"never closed\nmore');
    } catch (error) {
      expect((error as CsvParseError).line).toBe(2);
    }
  });

  it('enforces a maximum number of records', () => {
    expect(() => parseCsv('a\nb\nc\n', { maxRecords: 2 })).toThrow(/more than 2 rows/);
    expect(parseCsv('a\nb\n', { maxRecords: 2 })).toHaveLength(2);
  });

  it('supports other delimiters', () => {
    expect(parseCsv('a;"b;c"\n1;2', { delimiter: ';' })).toEqual([
      ['a', 'b;c'],
      ['1', '2'],
    ]);
    expect(parseCsv('a\tb\n', { delimiter: '\t' })).toEqual([['a', 'b']]);
    expect(() => parseCsv('a', { delimiter: '"' })).toThrow();
  });
});

describe('detectDelimiter', () => {
  it('picks the most frequent separator on the header line, ignoring quoted text', () => {
    expect(detectDelimiter('a,b,c\n1;2;3;4;5')).toBe(',');
    expect(detectDelimiter('a;b;c\n')).toBe(';');
    expect(detectDelimiter('a\tb\tc')).toBe('\t');
    expect(detectDelimiter('"a;b;c;d",e\n')).toBe(',');
    expect(detectDelimiter('single')).toBe(',');
  });
});
