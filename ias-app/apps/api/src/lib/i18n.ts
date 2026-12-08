/**
 * Error messages in the caller's language.
 *
 * Modules write their messages in English (short and friendly, see
 * docs/CONVENTIONS.md). Right before an error response is sent, app.ts runs
 * `localizeErrorPayload`, which swaps `error.message` and every message in
 * `error.fields` for the Spanish in lib/messages.es.ts when the request asks
 * for Spanish. Error codes never change. A message without a translation is
 * sent in English (and, outside production, logged once so the gap shows up).
 */
import type { FastifyRequest } from 'fastify';
import type { Language } from '@ias/shared';
import { DYNAMIC_MESSAGES_ES, MESSAGES_ES, type DynamicMessage, type MessageVars } from './messages.es';

/**
 * Language of a request: the best of en/es in Accept-Language ("es", "es-US",
 * "es-419;q=0.9"…); English when the header is missing or names neither.
 * The apps always send the language the person chose in the app.
 */
export function languageFromHeader(header: string | string[] | undefined): Language {
  const value = Array.isArray(header) ? header.join(',') : header;
  if (!value) return 'en';
  let best: Language = 'en';
  let bestQ = 0;
  for (const part of value.split(',')) {
    const [tag = '', ...params] = part.split(';');
    const base = tag.trim().toLowerCase().split('-')[0];
    if (base !== 'en' && base !== 'es') continue;
    const qParam = params.map((p) => /^\s*q\s*=\s*([\d.]+)\s*$/i.exec(p)).find(Boolean);
    const q = qParam ? Number(qParam[1]) : 1;
    if (q > bestQ) {
      best = base;
      bestQ = q;
    }
  }
  return best;
}

export function requestLanguage(request: FastifyRequest): Language {
  return languageFromHeader(request.headers['accept-language']);
}

/** Curly apostrophes and quotes compare equal to straight ones. */
function normalize(message: string): string {
  return message.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').trim();
}

const EXACT = new Map(Object.entries(MESSAGES_ES).map(([en, es]) => [normalize(en), es]));
const KNOWN_SPANISH = new Set(Object.values(MESSAGES_ES).map(normalize));

const PLACEHOLDER = /\{(\w+)\}/g;
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface CompiledPattern {
  regex: RegExp;
  entry: DynamicMessage;
}

function compile(entry: DynamicMessage): CompiledPattern {
  let source = '';
  let last = 0;
  for (const m of entry.en.matchAll(PLACEHOLDER)) {
    const name = m[1] ?? '';
    const index = m.index ?? 0;
    source += `${escapeRegex(entry.en.slice(last, index))}(?<${name}>${entry.match?.[name] ?? '.+?'})`;
    last = index + m[0].length;
  }
  source += escapeRegex(entry.en.slice(last));
  return { regex: new RegExp(`^${source}$`, 's'), entry };
}

const PATTERNS = DYNAMIC_MESSAGES_ES.map((entry) => compile({ ...entry, en: normalize(entry.en) }));

function fill(template: string, vars: MessageVars): string {
  return template.replace(PLACEHOLDER, (whole, name: string) => vars[name] ?? whole);
}

/** Spanish for an English message, or null when the catalog has none. */
function toSpanish(message: string): string | null {
  const key = normalize(message);
  const exact = EXACT.get(key);
  if (exact !== undefined) return exact;
  for (const { regex, entry } of PATTERNS) {
    const match = regex.exec(key);
    if (!match) continue;
    const vars: MessageVars = { ...match.groups };
    return typeof entry.es === 'function' ? entry.es(vars, (nested) => toSpanish(nested) ?? nested) : fill(entry.es, vars);
  }
  return null;
}

/** True when `message` has a Spanish translation (exact or by pattern). */
export function hasSpanish(message: string): boolean {
  return toSpanish(message) !== null;
}

export type MissingTranslationReporter = (message: string) => void;

/** Translates one message; unknown messages come back unchanged and are reported. */
export function translateMessage(message: string, language: Language, onMissing?: MissingTranslationReporter): string {
  if (language === 'en' || !message) return message;
  const spanish = toSpanish(message);
  if (spanish !== null) return spanish;
  if (onMissing && !KNOWN_SPANISH.has(normalize(message))) onMissing(message);
  return message;
}

const reported = new Set<string>();

/** Reporter that calls `warn` once per distinct message for the life of the process. */
export function reportOnce(warn: (message: string) => void): MissingTranslationReporter {
  return (message) => {
    if (reported.has(message) || reported.size >= 1000) return;
    reported.add(message);
    warn(message);
  };
}

interface ErrorPayload {
  error: { message?: unknown; fields?: unknown };
}

function isErrorPayload(payload: unknown): payload is ErrorPayload {
  return (
    typeof payload === 'object' &&
    payload !== null &&
    typeof (payload as { error?: unknown }).error === 'object' &&
    (payload as { error?: unknown }).error !== null
  );
}

/**
 * Returns the response body with `error.message` and `error.fields` in
 * `language`. Anything that is not an `{ error: { message } }` body is
 * returned as is; the body is copied, never mutated.
 */
export function localizeErrorPayload<T>(payload: T, language: Language, onMissing?: MissingTranslationReporter): T {
  if (language === 'en' || !isErrorPayload(payload)) return payload;
  const { error } = payload;
  const t = (message: string) => translateMessage(message, language, onMissing);
  const localized: Record<string, unknown> = { ...error };
  if (typeof error.message === 'string') localized.message = t(error.message);
  // `fields` is { field: [messages] }; anything else (an array, a string) is left exactly as sent.
  if (typeof error.fields === 'object' && error.fields !== null && !Array.isArray(error.fields)) {
    localized.fields = Object.fromEntries(
      Object.entries(error.fields as Record<string, unknown>).map(([field, messages]) => [
        field,
        Array.isArray(messages) ? messages.map((m) => (typeof m === 'string' ? t(m) : m)) : messages,
      ]),
    );
  }
  return { ...payload, error: localized };
}
