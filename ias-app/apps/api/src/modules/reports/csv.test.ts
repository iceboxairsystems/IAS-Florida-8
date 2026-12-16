import { describe, expect, it } from 'vitest';
import { CsvParseError, centsToDollars, escapeFormula, parseCsv, toCsv } from './csv';
import { addDays, localRange, startOfLocalDay } from './dates';

describe('parseCsv (RFC 4180)', () => {
  it('handles quotes, escaped quotes, separators and line breaks inside quotes', () => {
    const { records } = parseCsv('a,b,c\n"x, y","say ""hi""","line1\nline2"\n');
    expect(records).toEqual([
      { line: 1, fields: ['a', 'b', 'c'] },
      { line: 2, fields: ['x, y', 'say "hi"', 'line1\nline2'] },
    ]);
  });

  it('accepts CRLF, a byte order mark, blank lines and a last line without a newline', () => {
    const { records } = parseCsv('\uFEFFa,b\r\n\r\n1,2\r\n3,');
    expect(records.map((r) => r.fields)).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['3', ''],
    ]);
    expect(records[1]!.line).toBe(3);
  });

  it('detects semicolon and tab separators from the header', () => {
    expect(parseCsv('a;b\n1,5;2').records[1]!.fields).toEqual(['1,5', '2']);
    expect(parseCsv('a\tb\n1\t2').delimiter).toBe('\t');
  });

  it('keeps an empty quoted value and reports broken quoting', () => {
    expect(parseCsv('a,b\n"",x').records[1]!.fields).toEqual(['', 'x']);
    expect(() => parseCsv('a\n"open')).toThrow(CsvParseError);
    expect(() => parseCsv('a,b\n"x"y,z')).toThrow(/closing quote/);
  });
});

describe('toCsv', () => {
  it('writes a BOM, CRLF lines, quotes when needed and formats values', () => {
    const csv = toCsv(
      ['name', 'amount', 'ok', 'when', 'empty'],
      [['Pérez, José', '105.93', true, new Date('2026-12-01T15:30:00Z'), null]],
      { timeZone: 'America/New_York' },
    );
    expect(csv).toBe(
      '\uFEFFname,amount,ok,when,empty\r\n"Pérez, José",105.93,true,2026-12-01 10:30,\r\n',
    );
  });

  it('neutralizes formulas but leaves plain numbers alone', () => {
    expect(escapeFormula('=1+1')).toBe("'=1+1");
    // Phone numbers and signed numbers are not formulas.
    expect(escapeFormula('+13055551234')).toBe('+13055551234');
    expect(escapeFormula('+1 (305) 555-1234')).toBe('+1 (305) 555-1234');
    expect(escapeFormula('+cmd')).toBe("'+cmd");
    expect(escapeFormula('-2+3')).toBe("'-2+3");
    expect(escapeFormula('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(escapeFormula('\t=cmd')).toBe("'\t=cmd");
    expect(escapeFormula('-12.50')).toBe('-12.50');
    expect(escapeFormula('Normal text')).toBe('Normal text');
    const csv = toCsv(['x'], [['=cmd|"/C calc"!A0']], { timeZone: 'UTC' });
    expect(csv).toContain(`"'=cmd|""/C calc""!A0"`);
  });

  it('turns cents into dollar amounts', () => {
    expect(centsToDollars(10593)).toBe('105.93');
    expect(centsToDollars(-2850)).toBe('-28.50');
    expect(centsToDollars(5)).toBe('0.05');
    expect(centsToDollars(null)).toBeNull();
  });
});

describe('local dates', () => {
  it('converts local midnight in Miami to UTC across daylight saving time', () => {
    expect(startOfLocalDay('2026-12-01', 'America/New_York').toISOString()).toBe(
      '2026-12-01T05:00:00.000Z',
    );
    expect(startOfLocalDay('2026-07-01', 'America/New_York').toISOString()).toBe(
      '2026-07-01T04:00:00.000Z',
    );
    expect(startOfLocalDay('2026-03-08', 'America/New_York').toISOString()).toBe(
      '2026-03-08T05:00:00.000Z',
    );
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('defaults to the current month so far', () => {
    const range = localRange(
      'America/New_York',
      undefined,
      undefined,
      new Date('2026-12-15T12:00:00Z'),
    );
    expect(range.from).toBe('2026-12-01');
    expect(range.to).toBe('2026-12-15');
    expect(range.end.toISOString()).toBe('2026-12-16T05:00:00.000Z');
  });
});
