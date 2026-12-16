/**
 * CSV reading and writing for imports and spreadsheet exports.
 *
 * Reading follows RFC 4180 (quoted fields, "" escapes, line breaks inside
 * quotes, CRLF or LF) and also accepts what Excel produces in Spanish locales:
 * a UTF-8 byte order mark and ";" as the separator.
 *
 * Writing produces UTF-8 with a byte order mark (so Excel shows accents), CRLF
 * line endings, and neutralizes spreadsheet formulas: any text cell starting
 * with = + - @ (or a tab / carriage return) gets a leading apostrophe, except
 * plain numbers such as -12.50 and phone numbers such as +13055551234.
 */

export class CsvParseError extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(message);
    this.name = 'CsvParseError';
  }
}

export interface ParsedCsv {
  delimiter: ',' | ';' | '\t';
  /** Each record with the 1-based line number where it starts. */
  records: { line: number; fields: string[] }[];
}

/** Picks the separator from the header line (outside quotes). */
function detectDelimiter(text: string): ',' | ';' | '\t' {
  let inQuotes = false;
  const counts = { ',': 0, ';': 0, '\t': 0 };
  for (const ch of text) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (ch === '\n' || ch === '\r')) break;
    else if (!inQuotes && (ch === ',' || ch === ';' || ch === '\t')) counts[ch] += 1;
  }
  if (counts[';'] > counts[','] && counts[';'] >= counts['\t']) return ';';
  if (counts['\t'] > counts[','] && counts['\t'] > counts[';']) return '\t';
  return ',';
}

export function parseCsv(input: string): ParsedCsv {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const delimiter = detectDelimiter(text);
  const records: ParsedCsv['records'] = [];
  let fields: string[] = [];
  let field = '';
  let inQuotes = false;
  let quotedField = false;
  let line = 1;
  let recordLine = 1;
  let i = 0;

  const endField = () => {
    fields.push(field);
    field = '';
    quotedField = false;
  };
  const endRecord = () => {
    endField();
    // Skip blank lines (a single empty field).
    if (!(fields.length === 1 && fields[0] === '')) records.push({ line: recordLine, fields });
    fields = [];
  };

  while (i < text.length) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        // After a closing quote only a separator or a line break may follow.
        const next = text[i];
        if (next !== undefined && next !== delimiter && next !== '\n' && next !== '\r') {
          throw new CsvParseError(
            `Unexpected character after a closing quote on line ${line}`,
            line,
          );
        }
        continue;
      }
      if (ch === '\n') line += 1;
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      if (field.length === 0 && !quotedField) {
        inQuotes = true;
        quotedField = true;
        i += 1;
        continue;
      }
      // A quote in the middle of an unquoted field is kept as-is (lenient, like Excel).
      field += ch;
      i += 1;
      continue;
    }
    if (ch === delimiter) {
      endField();
      i += 1;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      endRecord();
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      i += 1;
      line += 1;
      recordLine = line;
      continue;
    }
    field += ch;
    i += 1;
  }
  if (inQuotes)
    throw new CsvParseError(
      `A quoted value that starts on line ${recordLine} is never closed`,
      recordLine,
    );
  if (field.length > 0 || fields.length > 0 || quotedField) endRecord();
  return { delimiter, records };
}

export type CsvCell = string | number | boolean | Date | null | undefined;

const FORMULA_START = /^[=+\-@\t\r]/;
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;
/** "+13055551234", "-12.50", "+1 (305) 555-0110": a sign followed only by digits and phone punctuation. */
const SIGNED_NUMBER_OR_PHONE = /^[+-][\d\s().-]+$/;

/**
 * Neutralizes a text cell that a spreadsheet would run as a formula ("=", "@",
 * or "+"/"-" followed by anything that could be an expression). Phone numbers
 * and plain signed numbers are left alone so they read normally.
 */
export function escapeFormula(value: string): string {
  if (PLAIN_NUMBER.test(value) || SIGNED_NUMBER_OR_PHONE.test(value)) return value;
  return FORMULA_START.test(value) ? `'${value}` : value;
}

function quote(value: string): string {
  return /[",\r\n;]|^\s|\s$/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export interface CsvFormatOptions {
  /** Time zone for timestamps (written as YYYY-MM-DD HH:MM local time). */
  timeZone: string;
}

function formatTimestamp(d: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
}

export function formatCell(value: CsvCell, options: CsvFormatOptions): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (value instanceof Date) return formatTimestamp(value, options.timeZone);
  return quote(escapeFormula(value));
}

/** Integer cents as a dollar amount a spreadsheet can add up: 10593 -> "105.93". */
export function centsToDollars(cents: number | null | undefined): string | null {
  if (cents === null || cents === undefined) return null;
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** Builds a complete CSV document (BOM + header + rows, CRLF). */
export function toCsv(
  header: readonly string[],
  rows: CsvCell[][],
  options: CsvFormatOptions,
): string {
  const lines = [header.map((h) => quote(escapeFormula(h))).join(',')];
  for (const row of rows) lines.push(row.map((cell) => formatCell(cell, options)).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
