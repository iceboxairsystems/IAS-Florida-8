/**
 * Small RFC 4180 CSV parser (no dependencies).
 *
 * - Fields separated by a delimiter (comma by default; `detectDelimiter`
 *   recognizes the semicolon and tab files some spreadsheet locales export).
 * - Records end with CRLF, LF or a lone CR.
 * - Quoted fields may contain delimiters, line breaks and doubled quotes ("").
 * - A UTF-8 byte-order mark at the start is ignored.
 * - Lenient where spreadsheets are sloppy: a quote inside an unquoted field is
 *   kept as a literal character, and text after a closing quote is appended.
 * - An unterminated quoted field is an error (it would swallow the rest of the file).
 */

export class CsvParseError extends Error {
  constructor(
    message: string,
    /** 1-based line where the problem starts. */
    readonly line: number,
  ) {
    super(message);
    this.name = 'CsvParseError';
  }
}

export interface CsvRecord {
  /** 1-based line where the record starts. */
  line: number;
  fields: string[];
}

export interface CsvOptions {
  delimiter?: string;
  /** Stop with an error after this many records (protects memory on huge uploads). */
  maxRecords?: number;
}

const BOM = '﻿';

/** Picks comma, semicolon or tab by counting them (outside quotes) on the first line. */
export function detectDelimiter(text: string): string {
  const candidates = [',', ';', '\t'];
  const counts = new Map<string, number>(candidates.map((c) => [c, 0]));
  let inQuotes = false;
  for (const ch of text.startsWith(BOM) ? text.slice(1) : text) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (ch === '\n' || ch === '\r')) break;
    else if (!inQuotes && counts.has(ch)) counts.set(ch, counts.get(ch)! + 1);
  }
  let best = ',';
  for (const c of candidates) if (counts.get(c)! > counts.get(best)!) best = c;
  return best;
}

export function parseCsvRecords(input: string, options: CsvOptions = {}): CsvRecord[] {
  const text = input.startsWith(BOM) ? input.slice(1) : input;
  const delimiter = options.delimiter ?? ',';
  if (delimiter.length !== 1 || delimiter === '"' || delimiter === '\n' || delimiter === '\r') {
    throw new Error('Invalid CSV delimiter');
  }
  const maxRecords = options.maxRecords ?? Number.POSITIVE_INFINITY;
  const records: CsvRecord[] = [];

  let fields: string[] = [];
  let field = '';
  let fieldStarted = false; // something (even an empty quoted string) was read for this field
  let inQuotes = false;
  let quoteLine = 0;
  let line = 1;
  let recordLine = 1;

  const endField = () => {
    fields.push(field);
    field = '';
    fieldStarted = false;
  };
  const endRecord = () => {
    endField();
    records.push({ line: recordLine, fields });
    if (records.length > maxRecords) {
      throw new CsvParseError(`The file has more than ${maxRecords} rows`, recordLine);
    }
    fields = [];
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === '\n' || (ch === '\r' && text[i + 1] !== '\n')) line++;
        field += ch;
      }
      continue;
    }
    if (ch === '"' && !fieldStarted) {
      inQuotes = true;
      fieldStarted = true;
      quoteLine = line;
      continue;
    }
    if (ch === delimiter) {
      endField();
      continue;
    }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRecord();
      line++;
      recordLine = line;
      continue;
    }
    field += ch;
    fieldStarted = true;
  }

  if (inQuotes) throw new CsvParseError('A quoted field is not closed', quoteLine);
  // Last record without a trailing line break.
  if (fieldStarted || field !== '' || fields.length > 0) endRecord();
  return records;
}

/** Parses CSV text into rows of fields. */
export function parseCsv(input: string, options: CsvOptions = {}): string[][] {
  return parseCsvRecords(input, options).map((r) => r.fields);
}
