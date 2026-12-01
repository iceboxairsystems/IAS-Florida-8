/**
 * Error messages in Spanish (Accept-Language: es).
 *
 * 1. Coverage: scans the API source and the shared zod schemas for every
 *    message an error response can carry and checks each one has Spanish in
 *    src/lib/messages.es.ts. Add the Spanish there when this test fails.
 * 2. Behavior: Spanish message and field messages for `es`, English for
 *    `en`/no header, dynamic messages, zod's default messages, and error codes
 *    that never change.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { PASSWORD_PROBLEM_MESSAGES, PASSWORD_PROBLEMS, formatJobNumber, type ApiErrorBody } from '@ias/shared';
import { AppError } from '../src/lib/errors';
import {
  hasSpanish,
  languageFromHeader,
  localizeErrorPayload,
  reportOnce,
  translateMessage,
} from '../src/lib/i18n';
import { DYNAMIC_MESSAGES_ES, UNTRANSLATED_DEVELOPER_MESSAGES } from '../src/lib/messages.es';
import { parse } from '../src/lib/validate';
import { seedScheduledJob } from '../src/modules/jobs/test-utils';
import { formatVisitTimes } from '../src/modules/jobs/time';
import { validateTemplate } from '../src/modules/notifications/templates/validate';
import { setupTestApp, type TestActor, type TestContext } from './helpers';

// ---------------------------------------------------------------------------
// Source scanner
// ---------------------------------------------------------------------------

const ROOT = path.resolve(__dirname, '../../..');
const API_SRC = path.join(ROOT, 'apps/api/src');
const SHARED_API = path.join(ROOT, 'packages/shared/src/api');

interface Found {
  /** The literal as written in the source, quotes included. */
  literal: string;
  /** "apps/api/src/modules/jobs/service.ts:123" */
  where: string;
  /** notFound('Job') produces "Job not found". */
  suffix?: string;
}

function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'testing' ? [] : tsFiles(full);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [full] : [];
  });
}

/** Index of the closing quote of the string literal that opens at `i`. */
function stringEnd(src: string, i: number): number {
  const quote = src[i];
  let j = i + 1;
  while (j < src.length) {
    const c = src[j];
    if (c === '\\') {
      j += 2;
      continue;
    }
    if (quote === '`' && c === '$' && src[j + 1] === '{') {
      let depth = 1;
      j += 2;
      while (j < src.length && depth > 0) {
        const d = src[j];
        if (d === '{') depth++;
        else if (d === '}') depth--;
        else if (d === "'" || d === '"' || d === '`') j = stringEnd(src, j);
        j++;
      }
      continue;
    }
    if (c === quote) return j;
    j++;
  }
  return j;
}

/** A `/` that starts a regex literal (not a division). */
function regexStart(src: string, i: number): boolean {
  let k = i - 1;
  while (k >= 0 && /\s/.test(src[k]!)) k--;
  return k < 0 || '(,=:[!&|?{};'.includes(src[k]!);
}

function regexEnd(src: string, i: number): number {
  let inClass = false;
  for (let j = i + 1; j < src.length; j++) {
    const c = src[j];
    if (c === '\\') j++;
    else if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) return j;
    else if (c === '\n') break;
  }
  return i;
}

/**
 * String literals from `start` until the expression ends: the bracket opened
 * at `start` closes (`untilClose`), or a `;`/`,`/`)` at depth 0.
 * `topLevelOnly` keeps literals that are direct arguments of the call.
 */
function literalsFrom(
  src: string,
  start: number,
  options: { untilClose: boolean; topLevelOnly?: boolean },
): { literal: string; index: number }[] {
  const out: { literal: string; index: number }[] = [];
  let depth = 0;
  for (let i = start; i < src.length; i++) {
    const c = src[i]!;
    if (c === "'" || c === '"' || c === '`') {
      const end = stringEnd(src, i);
      if (!options.topLevelOnly || depth === 1) out.push({ literal: src.slice(i, end + 1), index: i });
      i = end;
    } else if (c === '/' && src[i + 1] === '/') {
      i = src.indexOf('\n', i);
      if (i < 0) break;
    } else if (c === '/' && src[i + 1] === '*') {
      i = src.indexOf('*/', i) + 1;
    } else if (c === '/' && regexStart(src, i)) {
      i = regexEnd(src, i);
    } else if ('([{'.includes(c)) {
      depth++;
    } else if (')]}'.includes(c)) {
      depth--;
      if (options.untilClose ? depth === 0 : depth < 0) break;
    } else if (!options.untilClose && depth === 0 && (c === ';' || c === ',')) {
      break;
    }
  }
  return out;
}

const lineOf = (src: string, index: number) => src.slice(0, index).split('\n').length;

/** True when `index` sits in a comment (`// …`, or a JSDoc/block comment line). */
function inComment(src: string, index: number): boolean {
  const before = src.slice(src.lastIndexOf('\n', index - 1) + 1, index);
  return before.includes('//') || /^\s*(\/\*|\*)/.test(before);
}
const isMessage = (literal: string) => /\s/.test(literal);

/** Error helpers whose arguments are messages shown to people. */
const ERROR_CALL =
  /\b(badRequest|conflict|forbidden|notFound|unauthorized|mfaRequired|paymentFailed|serviceUnavailable|invalidSignature|toFriendlyStripeError|AppError|InvalidImageError|CsvParseError|super)\s*\(/g;
/** Default messages: `(message = '…')`, `fallback = '…'`, `const message = cond ? '…' : '…'`. */
const MESSAGE_ASSIGNMENT = /\b(?:message|fallback)\s*=(?![=>])\s*/g;
/** Message constants: `const PAYMENTS_UNAVAILABLE_MESSAGE = '…'`, `const STATUS_MESSAGES: Record<…> = {…}`. */
const MESSAGE_CONSTANT = /\bconst\s+[A-Z0-9_]*MESSAGES?\b([^=]*)=\s*/g;
/** app.ts builds bodies directly: `{ code, message: '…' }`. */
const MESSAGE_PROPERTY = /\b(?:message|error)\s*:\s*(?=['"`])/g;
/** zod refinements that take a message argument. */
const ZOD_METHOD =
  /\.(?:min|max|length|regex|refine|positive|nonnegative|negative|nonpositive|int|email|gt|gte|lt|lte|multipleOf|nonempty|startsWith|endsWith|includes)\s*\(/g;
/** `const NOTHING_TO_UPDATE = 'Nothing to update'` used as a zod message. */
const UPPER_CONSTANT = /\bconst\s+[A-Z][A-Z0-9_]*\s*=\s*(?=['"`])/g;

/** The catalog and the translator themselves. */
const NOT_SCANNED = [path.join('lib', 'messages.es.ts'), path.join('lib', 'i18n.ts')];

function scanApi(): Found[] {
  const found: Found[] = [];
  for (const file of tsFiles(API_SRC)) {
    const rel = path.relative(ROOT, file);
    if (NOT_SCANNED.some((name) => rel.endsWith(name))) continue;
    const src = readFileSync(file, 'utf8');
    const add = (literal: string, index: number, suffix?: string) => {
      if (isMessage(literal)) found.push({ literal, where: `${rel}:${lineOf(src, index)}`, ...(suffix ? { suffix } : {}) });
    };
    // lib/errors.ts defines the helpers (`${what} not found`); its default messages are found below.
    if (!rel.endsWith(path.join('lib', 'errors.ts'))) {
      for (const m of src.matchAll(ERROR_CALL)) {
        if (inComment(src, m.index)) continue;
        const open = m.index + m[0].length - 1;
        for (const { literal } of literalsFrom(src, open, { untilClose: true })) {
          if (m[1] === 'notFound') found.push({ literal, where: `${rel}:${lineOf(src, m.index)}`, suffix: ' not found' });
          else add(literal, m.index);
        }
      }
    }
    for (const m of src.matchAll(MESSAGE_ASSIGNMENT)) {
      if (inComment(src, m.index)) continue;
      for (const { literal } of literalsFrom(src, m.index + m[0].length, { untilClose: false })) add(literal, m.index);
    }
    for (const m of src.matchAll(MESSAGE_CONSTANT)) {
      if (inComment(src, m.index) || m[1]?.includes('Language')) continue; // already bilingual ({ en, es })
      for (const { literal } of literalsFrom(src, m.index + m[0].length, { untilClose: false })) add(literal, m.index);
    }
    if (rel.endsWith(path.join('src', 'app.ts'))) {
      for (const m of src.matchAll(MESSAGE_PROPERTY)) {
        if (inComment(src, m.index)) continue;
        const i = m.index + m[0].length;
        add(src.slice(i, stringEnd(src, i) + 1), m.index);
      }
    }
  }
  return found;
}

function scanSharedSchemas(): Found[] {
  const found: Found[] = [];
  for (const name of readdirSync(SHARED_API)) {
    if (!name.endsWith('.ts') || name.endsWith('.test.ts')) continue;
    const file = path.join(SHARED_API, name);
    const src = readFileSync(file, 'utf8');
    const rel = path.relative(ROOT, file);
    const add = (literal: string, index: number) => {
      if (isMessage(literal)) found.push({ literal, where: `${rel}:${lineOf(src, index)}` });
    };
    for (const m of src.matchAll(ZOD_METHOD)) {
      if (inComment(src, m.index)) continue;
      const open = m.index + m[0].length - 1;
      for (const { literal } of literalsFrom(src, open, { untilClose: true, topLevelOnly: true })) add(literal, m.index);
    }
    for (const m of [...src.matchAll(MESSAGE_PROPERTY), ...src.matchAll(UPPER_CONSTANT)]) {
      if (inComment(src, m.index)) continue;
      const i = m.index + m[0].length;
      add(src.slice(i, stringEnd(src, i) + 1), m.index);
    }
  }
  return found;
}

/** The text of a plain string literal. */
function unquote(literal: string): string {
  return literal.slice(1, -1).replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)/g, (_, esc: string) => {
    if (esc.startsWith('u{')) return String.fromCodePoint(parseInt(esc.slice(2, -1), 16));
    if (esc.startsWith('u') || esc.startsWith('x')) return String.fromCharCode(parseInt(esc.slice(1), 16));
    return ({ n: '\n', t: '\t' } as Record<string, string>)[esc] ?? esc;
  });
}

/** "Upload up to ${N} photos" and "Upload up to {count} photos" both become "Upload up to {} photos". */
const sourceShape = (template: string) => template.slice(1, -1).replace(/\$\{[^}]*(?:\{[^}]*\}[^}]*)*\}/g, '{}');
const catalogShape = (en: string) => en.replace(/\{\w+\}/g, '{}').replace(/[‘’]/g, "'");
const DYNAMIC_SHAPES = new Set(DYNAMIC_MESSAGES_ES.map((d) => catalogShape(d.en)));

function untranslated(found: Found[]): string[] {
  const missing: string[] = [];
  for (const { literal, where, suffix } of found) {
    const dynamic = literal.startsWith('`') && literal.includes('${');
    if (dynamic) {
      const shape = sourceShape(literal).replace(/[‘’]/g, "'") + (suffix ?? '');
      if (!DYNAMIC_SHAPES.has(shape)) missing.push(`${where}  ${literal}${suffix ?? ''}  (add a DYNAMIC_MESSAGES_ES entry)`);
      continue;
    }
    const message = unquote(literal) + (suffix ?? '');
    if (UNTRANSLATED_DEVELOPER_MESSAGES.includes(message)) continue;
    if (!hasSpanish(message)) missing.push(`${where}  ${JSON.stringify(message)}`);
  }
  return missing;
}

describe('Spanish coverage', () => {
  const api = scanApi();
  const shared = scanSharedSchemas();

  it('finds the messages (scanner sanity check)', () => {
    expect(api.length).toBeGreaterThan(200);
    expect(shared.length).toBeGreaterThan(80);
    const texts = [...api, ...shared].map((f) => f.literal + (f.suffix ?? ''));
    expect(texts).toContain("'Job' not found");
    expect(texts).toContain("'This estimate is already signed'");
    expect(texts).toContain("'Enter a valid US phone number'");
    expect(texts).toContain('`Upload up to ${PHOTO_MAX_FILES} photos at a time`');
    expect(texts).toContain("'This job has not started yet'"); // STATUS_MESSAGES
    expect(texts).toContain("'Please sign in'"); // default parameter
    expect(texts).toContain("'Nothing to update'"); // NOTHING_TO_UPDATE
    expect(texts).toContain("'The refund could not be processed'"); // toFriendlyStripeError fallback
  });

  it('every API error message has Spanish', () => {
    expect(untranslated(api)).toEqual([]);
  });

  it('every message in the shared zod schemas has Spanish', () => {
    expect(untranslated(shared)).toEqual([]);
  });

  it('the developer-only ignore list holds only messages that still exist', () => {
    const literals = new Set(api.map((f) => (f.literal.startsWith('`') ? f.literal : unquote(f.literal))));
    for (const message of UNTRANSLATED_DEVELOPER_MESSAGES) expect(literals).toContain(message);
  });

  it('password policy messages use the Spanish from @ias/shared', () => {
    for (const problem of PASSWORD_PROBLEMS) {
      const { en, es } = PASSWORD_PROBLEM_MESSAGES[problem];
      expect(translateMessage(en, 'es')).toBe(es);
    }
  });

  it('template checks match the Spanish of the template validator', () => {
    const cases: Parameters<typeof validateTemplate>[] = [
      ['job_scheduled', 'sms', 'en', { subject: 'Hi', body: 'Hi {{bogus}} {{ bad }}' }],
      ['job_scheduled', 'sms', 'en', { subject: null, body: `IAS Florida ${'a'.repeat(360)} Reply STOP` }],
      ['login_code', 'sms', 'en', { subject: null, body: 'IAS Florida says hello' }],
      ['job_scheduled', 'email', 'en', { subject: null, body: 'x'.repeat(5001) }],
      ['job_scheduled', 'email', 'en', { subject: `Line one\n${'y'.repeat(200)}`, body: 'Hello' }],
      ['job_scheduled', 'push', 'en', { subject: null, body: 'Line one\nline two' }],
    ];
    let checked = 0;
    for (const [key, channel, , template] of cases) {
      const en = validateTemplate(key, channel, 'en', template);
      const es = validateTemplate(key, channel, 'es', template);
      expect(Object.keys(es)).toEqual(Object.keys(en));
      for (const [field, messages] of Object.entries(en)) {
        messages.forEach((message, i) => {
          expect(translateMessage(message, 'es')).toBe(es[field]?.[i]);
          checked++;
        });
      }
    }
    expect(checked).toBeGreaterThanOrEqual(10);
  });
});

// ---------------------------------------------------------------------------
// Unit behavior
// ---------------------------------------------------------------------------

describe('languageFromHeader', () => {
  it.each([
    ['es', 'es'],
    ['es-US', 'es'],
    ['es-419', 'es'],
    ['ES-us', 'es'],
    ['es-US,es;q=0.9,en;q=0.8', 'es'],
    ['en-US,en;q=0.9,es;q=0.8', 'en'],
    ['fr-FR,es;q=0.5', 'es'],
    ['en;q=0.5,es;q=0.7', 'es'],
    ['es;q=0', 'en'],
    ['fr', 'en'],
    ['*', 'en'],
    ['', 'en'],
    [undefined, 'en'],
  ])('%s → %s', (header, language) => {
    expect(languageFromHeader(header)).toBe(language);
  });
});

describe('translateMessage', () => {
  it('translates messages with dynamic parts', () => {
    expect(translateMessage('The sealed copy of estimate E-1004 does not match its seal. Contact the owner.', 'es')).toBe(
      'La copia sellada del presupuesto E-1004 no coincide con su sello. Avísale al dueño.',
    );
    expect(translateMessage("A declined estimate can't be sent. Duplicate it to send a new one.", 'es')).toBe(
      'Un presupuesto rechazado no se puede enviar. Duplícalo para enviar uno nuevo.',
    );
    expect(translateMessage("A void estimate can't be signed", 'es')).toBe('Un presupuesto anulado no se puede firmar');
    expect(translateMessage('Another item already uses the code AC-101', 'es')).toBe('Otro artículo ya usa el código AC-101');
    expect(translateMessage('The balance due is $1,234.50', 'es')).toBe('El saldo pendiente es $1,234.50');
    expect(translateMessage('Upload up to 10 photos at a time', 'es')).toBe('Sube hasta 10 fotos a la vez');
    expect(translateMessage('Add at least one item to "Better" before sending', 'es')).toBe(
      'Agrega al menos una línea a "Better" antes de enviarlo',
    );
    expect(translateMessage('List every option exactly once', 'es')).toBe('Incluye cada opción una sola vez');
    expect(translateMessage('At most $10,000', 'es')).toBe('Máximo $10,000');
    expect(translateMessage('The file could not be read (line 7): A quoted field is not closed', 'es')).toBe(
      'No pudimos leer el archivo (línea 7): Hay un campo con comillas que no se cierran',
    );
  });

  it('translates "<What> not found" and curly apostrophes alike', () => {
    expect(translateMessage('Customer not found', 'es')).toBe('No encontramos al cliente');
    expect(translateMessage('This equipment is not at the job’s address', 'es')).toBe(
      'Este equipo no está en la dirección del trabajo',
    );
    expect(translateMessage("This equipment is not at the job's address", 'es')).toBe(
      'Este equipo no está en la dirección del trabajo',
    );
  });

  it('translates schedule conflicts, date included', () => {
    const { date, window } = formatVisitTimes(
      new Date('2027-01-20T13:00:00Z'),
      new Date('2027-01-20T15:00:00Z'),
      'en',
      'America/New_York',
    );
    const en = `Carlos Pérez already has ${formatJobNumber(1004)} (AC not cooling (upstairs)) on ${date}, ${window}`;
    expect(translateMessage(en, 'es')).toBe(
      `Carlos Pérez ya tiene ${formatJobNumber(1004)} (AC not cooling (upstairs)) el miércoles 20 de enero, ${window}`,
    );
  });

  it('keeps English for en and for messages it does not know, reporting each once', () => {
    expect(translateMessage('Job not found', 'en')).toBe('Job not found');
    const seen: string[] = [];
    const report = reportOnce((m) => seen.push(m));
    expect(translateMessage('A brand new message nobody translated', 'es', report)).toBe(
      'A brand new message nobody translated',
    );
    translateMessage('A brand new message nobody translated', 'es', report);
    expect(seen).toEqual(['A brand new message nobody translated']);
    // Already Spanish: nothing to report.
    translateMessage('No encontramos el trabajo', 'es', report);
    expect(seen).toHaveLength(1);
  });

  it("translates zod's default messages by issue code", () => {
    const schema = z.strictObject({
      name: z.string(),
      nick: z.string().min(1),
      code: z.string().min(3).max(5),
      email: z.email(),
      id: z.uuid(),
      at: z.iso.datetime(),
      day: z.iso.date(),
      kind: z.enum(['a', 'b']),
      yes: z.literal(true),
      count: z.number().int().min(1).max(10),
      whole: z.number().int(),
      ratio: z.number(),
      tags: z.array(z.string()).min(1).max(2),
      step: z.number().multipleOf(5),
      prefix: z.string().startsWith('ias_'),
      pattern: z.string().regex(/^\d+$/),
    });
    let error: unknown;
    try {
      parse(schema, {
        nick: '',
        code: 'abcdefgh',
        email: 'nope',
        id: 'x',
        at: 'yesterday',
        day: '2026-13-45',
        kind: 'c',
        yes: false,
        count: 11,
        whole: 1.5,
        ratio: 'many',
        tags: ['a', 'b', 'c'],
        step: 7,
        prefix: 'x',
        pattern: 'abc',
        extra: 1,
      });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(AppError);
    const fields = (error as AppError).fields ?? {};
    const es = Object.fromEntries(
      Object.entries(fields).map(([k, messages]) => [k, messages.map((m) => translateMessage(m, 'es'))]),
    );
    for (const messages of Object.values(fields)) for (const m of messages) expect(hasSpanish(m), m).toBe(true);
    expect(es).toMatchObject({
      name: ['Este campo es obligatorio'],
      nick: ['Este campo es obligatorio'],
      code: ['Usa como máximo 5 caracteres'],
      email: ['Escribe un correo válido'],
      id: ['El identificador no es válido'],
      at: ['La fecha y hora no son válidas'],
      day: ['La fecha no es válida'],
      kind: ['Elige una opción válida'],
      yes: ['Este valor no es válido'],
      count: ['Debe ser 10 o menos'],
      whole: ['Escribe un número válido'],
      ratio: ['Escribe un número válido'],
      tags: ['Puedes agregar hasta 2'],
      step: ['Debe ser múltiplo de 5'],
      prefix: ['Debe empezar con "ias_"'],
      pattern: ['El formato no es válido'],
      _: ['Campo no reconocido: "extra"'],
    });
    expect(translateMessage('Too small: expected string to have >=3 characters', 'es')).toBe('Usa al menos 3 caracteres');
    expect(translateMessage('Too small: expected array to have >=1 items', 'es')).toBe('Agrega al menos uno');
    expect(translateMessage('Too small: expected number to be >=1', 'es')).toBe('Debe ser 1 o más');
  });

  it('localizes a whole error body without touching codes, ids or extra data', () => {
    const body = {
      error: {
        code: 'conflict',
        message: 'This time overlaps another job for a technician',
        fields: { technicianIds: ['One of the technicians is not an active team member'] },
        requestId: 'req-1',
      },
      conflicts: [{ jobId: 'j1' }],
    };
    const copy = structuredClone(body);
    const es = localizeErrorPayload(body, 'es');
    expect(es).toEqual({
      error: {
        code: 'conflict',
        message: 'Este horario choca con otro trabajo de un técnico',
        fields: { technicianIds: ['Uno de los técnicos no está activo en el equipo'] },
        requestId: 'req-1',
      },
      conflicts: [{ jobId: 'j1' }],
    });
    expect(body).toEqual(copy);
    expect(localizeErrorPayload(body, 'en')).toBe(body);
    expect(localizeErrorPayload({ items: [] }, 'es')).toEqual({ items: [] });
  });
});

// ---------------------------------------------------------------------------
// Through the API
// ---------------------------------------------------------------------------

describe('error responses through the API', () => {
  let t: TestContext;
  let owner: TestActor;

  beforeAll(async () => {
    t = await setupTestApp();
  });
  afterAll(async () => t.close());
  beforeEach(async () => {
    await t.reset();
    owner = await t.staff('owner');
  });

  const call = (
    language: string | null,
    options: { method?: 'GET' | 'POST'; url: string; payload?: unknown; actor?: TestActor | null },
  ) =>
    t.app.inject({
      method: options.method ?? 'GET',
      url: options.url,
      headers: {
        ...(options.actor === null ? {} : (options.actor ?? owner).headers),
        ...(language ? { 'accept-language': language } : {}),
      },
      ...(options.payload !== undefined ? { payload: options.payload as Record<string, unknown> } : {}),
    });

  const badCustomer = { method: 'POST' as const, url: '/api/v1/team/customers', payload: { type: 'residential', email: 'nope' } };

  it('answers validation errors in Spanish, fields included', async () => {
    const res = await call('es-US,es;q=0.9', badCustomer);
    expect(res.statusCode).toBe(400);
    const body = res.json<ApiErrorBody>();
    expect(body.error.code).toBe('validation_failed');
    expect(body.error.message).toBe('Algunos campos no son válidos');
    expect(body.error.fields?.email).toEqual(['Escribe un correo válido']);

    const english = (await call(null, badCustomer)).json<ApiErrorBody>().error.fields ?? {};
    expect(Object.keys(english).length).toBeGreaterThan(0);
    for (const [field, messages] of Object.entries(english)) {
      expect(body.error.fields?.[field]).toEqual(messages.map((m) => translateMessage(m, 'es')));
      for (const message of messages) expect(body.error.fields?.[field]).not.toContain(message);
    }
  });

  it('answers in English for en and when there is no header', async () => {
    for (const language of ['en-US', null]) {
      const res = await call(language, badCustomer);
      const body = res.json<ApiErrorBody>();
      expect(body.error.message).toBe('Some fields are not valid');
      expect(body.error.fields?.email).toEqual(['Enter a valid email address']);
    }
  });

  it('translates module messages, the 404 handler and sign-in errors; codes never change', async () => {
    const requests = [
      { url: `/api/v1/team/jobs/${crypto.randomUUID()}` },
      { url: '/api/v1/team/no-such-route' },
      { url: '/api/v1/team/jobs', actor: null },
      badCustomer,
    ];
    const expected = ['No encontramos el trabajo', 'No lo encontramos', 'Inicia sesión para continuar', 'Algunos campos no son válidos'];
    for (const [i, request] of requests.entries()) {
      const en = await call('en', request);
      const es = await call('es', request);
      expect(es.statusCode).toBe(en.statusCode);
      const enBody = en.json<ApiErrorBody>();
      const esBody = es.json<ApiErrorBody>();
      expect(esBody.error.code).toBe(enBody.error.code);
      expect(Object.keys(esBody.error.fields ?? {})).toEqual(Object.keys(enBody.error.fields ?? {}));
      expect(esBody.error.message).toBe(expected[i]);
      expect(enBody.error.message).not.toBe(esBody.error.message);
    }
  });

  it('translates schedule conflicts sent by the jobs error handler', async () => {
    const tech = await t.staff('technician', { name: 'Carlos Pérez' });
    const customer = await t.customer();
    const busy = await seedScheduledJob(t.db, customer, '2027-01-20T13:00:00.000Z', [tech.id]);
    const res = await call('es', {
      method: 'POST',
      url: '/api/v1/team/jobs',
      payload: {
        customerId: customer.id,
        propertyId: customer.propertyId,
        type: 'service_call',
        summary: 'Overlapping visit',
        window: { start: '2027-01-20T14:00:00.000Z', end: '2027-01-20T16:00:00.000Z' },
        technicianIds: [tech.id],
      },
    });
    expect(res.statusCode).toBe(409);
    const body = res.json<ApiErrorBody & { conflicts: unknown[] }>();
    expect(body.error.code).toBe('conflict');
    expect(body.error.message).toBe('Este horario choca con otro trabajo de un técnico');
    expect(body.error.fields?.technicianIds?.[0]).toMatch(
      new RegExp(`^Carlos Pérez ya tiene J-${busy.number} \\(.*\\) el miércoles 20 de enero, `),
    );
    expect(body.conflicts).toHaveLength(1);
  });
});
