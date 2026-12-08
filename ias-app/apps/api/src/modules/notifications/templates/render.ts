/**
 * Template rendering for automatic messages.
 *
 * Syntax (what the owner edits):
 * - `{{name}}` placeholders, e.g. {{customerName}}. Unknown names are rejected when saving.
 * - Email bodies are plain text. Blank lines separate paragraphs, lines starting
 *   with "- " make a list, a line `[Button text]({{link}})` makes a button and a
 *   line holding only `{{code}}` shows the code in large type.
 *
 * Missing values never break a message: "Label: {{value}}" lines are dropped,
 * a few values have friendly fallbacks ("your technician") and the sentence is
 * tidied ("Hi ," -> "Hi,"). Values are HTML-escaped in emails, and buttons
 * only link to http(s) URLs.
 *
 * Text messages use the basic SMS alphabet (GSM-7): characters outside it are
 * replaced (á -> a, "–" -> "-") so a Spanish message costs the same as an
 * English one (160 characters per part instead of 70).
 */
import type { Language, NotificationChannel } from '@ias/shared';
import { COMPANY } from '../company';
import { BRAND_MARK_PNG } from './brand-mark';

export type TemplateVars = Record<string, string | number | null | undefined>;

export interface TemplateText {
  subject: string | null;
  body: string;
}

export interface RenderedMessage {
  subject: string | null;
  /** SMS text, push body, or the email's plain-text version. */
  body: string;
  /** Email only. */
  html: string | null;
}

const PLACEHOLDER = /\{\{\s*([A-Za-z][A-Za-z0-9_]{0,39})\s*\}\}/g;
const BUTTON_LINE = /^\[([^\]\n]{1,80})\]\(([^)\s]{1,500})\)$/;
const LIST_ITEM = /^[-•]\s+(.*)$/;
/** "Date: {{date}}" or "When: {{date}}, {{window}}" — a label followed only by placeholders. */
const LABEL_PREFIX = /^[^:{}\n]{1,40}:(.*)$/;
const MAX_VALUE_LENGTH = 1000;

/** Friendly words used when a value is missing, so the sentence still reads well. */
const FALLBACKS: Record<Language, Record<string, string>> = {
  en: { technicianName: 'your technician' },
  es: { technicianName: 'tu técnico' },
};

/** Unique placeholder names used in a text, in order of appearance. */
export function placeholdersIn(text: string): string[] {
  const names = new Set<string>();
  for (const match of text.matchAll(PLACEHOLDER)) names.add(match[1]!);
  return [...names];
}

/** True when the text has braces that are not valid placeholders, e.g. "{{customer name}}" or "{{name". */
export function hasMalformedPlaceholder(text: string): boolean {
  const stripped = text.replace(PLACEHOLDER, '');
  return stripped.includes('{{') || stripped.includes('}}');
}

function valueOf(vars: TemplateVars, name: string): string {
  const raw = vars[name];
  if (raw === null || raw === undefined) return '';
  const text = String(raw).trim();
  return text.length > MAX_VALUE_LENGTH ? `${text.slice(0, MAX_VALUE_LENGTH - 1)}…` : text;
}

/** Substitutes placeholders in one line. Returns null when the line should disappear (empty "Label: {{x}}"). */
/** True for a "Label: {{a}}, {{b}}" line whose values are all missing. */
function isEmptyLabelLine(line: string, vars: TemplateVars): boolean {
  const match = LABEL_PREFIX.exec(line.trim());
  if (!match) return false;
  const rest = match[1]!;
  const names = placeholdersIn(rest);
  if (names.length === 0 || rest.replace(PLACEHOLDER, '').replace(/[\s,;·/–—-]/g, '') !== '') return false;
  return names.every((name) => valueOf(vars, name) === '');
}

function renderLine(line: string, vars: TemplateVars, language: Language, dropEmptyLabels = true): string | null {
  if (dropEmptyLabels && isEmptyLabelLine(line, vars)) return null;
  const startsWithPlaceholder = /^\s*\{\{/.test(line);
  let usedEmpty = false;
  let out = line.replace(PLACEHOLDER, (_m, name: string) => {
    const value = valueOf(vars, name) || FALLBACKS[language][name] || '';
    if (value === '') usedEmpty = true;
    return value;
  });
  if (usedEmpty) {
    out = tidy(out);
    // "Date: Tuesday," when the second value of a label line is missing.
    if (LABEL_PREFIX.test(line.trim())) out = out.replace(/[\s,;]+$/, '');
  }
  // A value ending in "." before the template's own period ("8:00 a.m.." -> "8:00 a.m.").
  out = out.replace(/(?<!\.)\.\.(?!\.)/g, '.');
  // "your technician is on the way" at the start of a sentence -> "Your technician..."
  if (startsWithPlaceholder) out = out.replace(/^(\s*)(\p{Ll})/u, (_m, space: string, ch: string) => space + ch.toUpperCase());
  if (usedEmpty && out.trim() === '') return null;
  return out;
}

/** Cleans up punctuation left behind by empty values. */
function tidy(text: string): string {
  return text
    .replace(/\(\s*[,;–-]?\s*\)/g, '')
    .replace(/,(\s*,)+/g, ',')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([,.!?;:)])/g, '$1')
    .replace(/,(?=[.!?;:])/g, '')
    .replace(/,{2,}/g, ',')
    .trim();
}

/** Renders plain text (SMS, push): every line substituted, empty "Label: {{x}}" lines removed. */
export function renderPlain(template: string, vars: TemplateVars, language: Language, dropEmptyLabels = true): string {
  const lines: string[] = [];
  for (const line of template.split(/\r?\n/)) {
    const rendered = renderLine(line, vars, language, dropEmptyLabels);
    if (rendered !== null) lines.push(rendered.replace(/[ \t]+$/g, ''));
  }
  return lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ---------------------------------------------------------------- SMS (GSM-7)

const GSM_BASIC =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
const GSM_EXTENDED = '^{}\\[~]|€\f';
const GSM_SET = new Set([...GSM_BASIC]);
const GSM_EXT_SET = new Set([...GSM_EXTENDED]);

const SMS_REPLACEMENTS: Record<string, string> = {
  á: 'a', í: 'i', ó: 'o', ú: 'u', â: 'a', ê: 'e', î: 'i', ô: 'o', û: 'u', ã: 'a', õ: 'o', ç: 'c', ë: 'e', ï: 'i',
  Á: 'A', Í: 'I', Ó: 'O', Ú: 'U', Â: 'A', Ê: 'E', Î: 'I', Ô: 'O', Û: 'U', Ã: 'A', Õ: 'O', È: 'E', Ì: 'I', Ò: 'O', Ù: 'U', À: 'A',
  '‘': "'", '’': "'", '‚': "'", '´': "'", '`': "'", '“': '"', '”': '"', '„': '"', '«': '"', '»': '"',
  '–': '-', '—': '-', '‒': '-', '−': '-', '…': '...', '•': '*', '·': '-', ' ': ' ', ' ': ' ', ' ': ' ',
  ' ': ' ', '​': '', '\t': ' ', '™': 'TM', '®': '(R)', '©': '(C)', '°': ' deg',
};

/** Replaces characters outside the SMS alphabet with close equivalents (emoji are kept). */
export function toSmsAlphabet(text: string): string {
  let out = '';
  for (const ch of text) out += GSM_SET.has(ch) || GSM_EXT_SET.has(ch) ? ch : (SMS_REPLACEMENTS[ch] ?? ch);
  return out;
}

export interface SmsInfo {
  characters: number;
  segments: number;
  encoding: 'GSM-7' | 'UCS-2';
}

/** How carriers will split a text message into parts. */
export function smsInfo(text: string): SmsInfo {
  const chars = [...text];
  const gsm = chars.every((ch) => GSM_SET.has(ch) || GSM_EXT_SET.has(ch));
  if (gsm) {
    const units = chars.reduce((n, ch) => n + (GSM_EXT_SET.has(ch) ? 2 : 1), 0);
    return { characters: units, segments: units <= 160 ? 1 : Math.ceil(units / 153), encoding: 'GSM-7' };
  }
  const units = text.length; // UTF-16 code units
  return { characters: units, segments: units <= 70 ? 1 : Math.ceil(units / 67), encoding: 'UCS-2' };
}

// ---------------------------------------------------------------- Email

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHttpUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

type Block =
  | { kind: 'paragraph'; lines: string[] }
  | { kind: 'list'; items: string[] }
  | { kind: 'button'; label: string; url: string }
  | { kind: 'code'; code: string };

/** Parses the email template into blocks, then substitutes values inside each block (so values can't create buttons). */
function renderEmailBlocks(template: string, vars: TemplateVars, language: Language): Block[] {
  const blocks: Block[] = [];
  const paragraphs = template.replace(/\r\n/g, '\n').split(/\n\s*\n/);
  for (const paragraph of paragraphs) {
    let text: string[] = [];
    let items: string[] = [];
    const flushText = () => {
      if (text.length) blocks.push({ kind: 'paragraph', lines: text });
      text = [];
    };
    const flushList = () => {
      if (items.length) blocks.push({ kind: 'list', items });
      items = [];
    };
    for (const raw of paragraph.split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      const button = BUTTON_LINE.exec(line);
      if (button) {
        flushText();
        flushList();
        const label = renderPlain(button[1]!, vars, language);
        const url = safeHttpUrl(renderPlain(button[2]!, vars, language));
        if (label && url) blocks.push({ kind: 'button', label, url });
        continue;
      }
      if (/^\{\{\s*code\s*\}\}$/.test(line)) {
        flushText();
        flushList();
        const code = valueOf(vars, 'code');
        if (code) blocks.push({ kind: 'code', code });
        continue;
      }
      const item = LIST_ITEM.exec(line);
      if (item) {
        flushText();
        const rendered = renderLine(item[1]!, vars, language);
        if (rendered) items.push(rendered);
        continue;
      }
      flushList();
      const rendered = renderLine(line, vars, language);
      if (rendered !== null) text.push(rendered);
    }
    flushText();
    flushList();
  }
  return blocks;
}

function blocksToText(blocks: Block[]): string {
  return blocks
    .map((b) => {
      switch (b.kind) {
        case 'paragraph':
          return b.lines.join('\n');
        case 'list':
          return b.items.map((i) => `- ${i}`).join('\n');
        case 'button':
          return `${b.label}: ${b.url}`;
        case 'code':
          return b.code;
      }
    })
    .join('\n\n');
}

/** Escapes text, then turns bare URLs into links. */
function richText(text: string): string {
  return escapeHtml(text).replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)'"]/g, (url) => `<a href="${url}" style="color:#0369A1;text-decoration:underline;">${url}</a>`);
}

const FONT = "Manrope, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const C = {
  navy: '#050B14',
  navy2: '#0A1929',
  ice: '#7DD3FC',
  sky: '#0EA5E9',
  orange: '#F97316',
  page: '#EEF3F8',
  text: '#0A1929',
  muted: '#475569',
  line: '#DCE5EE',
};

/**
 * The official logo for e-mail: the mark as a small PNG (data URI; inline SVG
 * doesn't render in most inboxes), the orange bar as a colored cell and the
 * wordmark as styled text, so it still reads "IAS FLORIDA LLC" where images are
 * blocked (the image's alt is an asterisk in the mark's color).
 */
const LOGO_HTML = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;"><tr>
        <td style="vertical-align:middle;padding:0 11px 0 0;"><img src="${BRAND_MARK_PNG}" width="42" height="42" alt="&#10035;" style="display:block;width:42px;height:42px;border:0;outline:none;color:#68DDFF;font-size:30px;line-height:42px;text-align:center;text-decoration:none;"></td>
        <td style="vertical-align:middle;width:2px;background:${C.orange};font-size:0;line-height:0;">&nbsp;</td>
        <td style="vertical-align:middle;padding:0 0 0 9px;">
          <div style="font-family:${FONT};font-size:26px;line-height:26px;font-weight:800;letter-spacing:-0.5px;color:#FFFFFF;">IAS</div>
          <div style="font-family:${FONT};font-size:9px;line-height:11px;font-weight:700;letter-spacing:3px;color:${C.orange};padding-top:3px;">FLORIDA LLC</div>
        </td>
      </tr></table>`;

function blocksToHtml(blocks: Block[]): string {
  return blocks
    .map((b) => {
      switch (b.kind) {
        case 'paragraph':
          return `<p style="margin:0 0 18px;font-family:${FONT};font-size:16px;line-height:1.6;color:${C.text};">${b.lines.map(richText).join('<br>')}</p>`;
        case 'list':
          return `<ul style="margin:0 0 18px;padding-left:22px;font-family:${FONT};font-size:16px;line-height:1.6;color:${C.text};">${b.items
            .map((i) => `<li style="margin:0 0 6px;">${richText(i)}</li>`)
            .join('')}</ul>`;
        case 'button':
          return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 24px;"><tr><td style="border-radius:10px;background:${C.orange};"><a href="${escapeHtml(b.url)}" target="_blank" style="display:inline-block;padding:14px 26px;font-family:${FONT};font-size:16px;font-weight:700;line-height:1.2;color:${C.navy};text-decoration:none;border-radius:10px;">${escapeHtml(b.label)}</a></td></tr></table>`;
        case 'code':
          return `<p style="margin:0 0 22px;"><span style="display:inline-block;padding:14px 22px;border:1px solid ${C.ice};border-radius:12px;background:#F0F9FF;font-family:'SFMono-Regular',Menlo,Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:8px;color:${C.navy};">${escapeHtml(b.code)}</span></p>`;
      }
    })
    .join('\n');
}

const FOOTER: Record<Language, { customer: string; staff: string; callUs: string }> = {
  en: {
    customer: 'You are receiving this email about your service with IAS Florida.',
    staff: 'You are receiving this email because you are part of the IAS Florida team.',
    callUs: 'Questions? Call us',
  },
  es: {
    customer: 'Recibes este correo por tu servicio con IAS Florida.',
    staff: 'Recibes este correo porque formas parte del equipo de IAS Florida.',
    callUs: '¿Preguntas? Llámanos',
  },
};

export interface EmailLayoutOptions {
  language: Language;
  subject: string;
  /** Hidden preview line shown by inboxes next to the subject. */
  preheader: string;
  audience: 'customer' | 'staff';
}

/** Wraps rendered blocks in the branded, responsive layout (dark header, light body). */
function emailLayout(contentHtml: string, options: EmailLayoutOptions): string {
  const f = FOOTER[options.language];
  const tagline = options.language === 'es' ? 'Aire acondicionado · Miami-Dade y Broward' : 'Air conditioning · Miami-Dade & Broward';
  return `<!DOCTYPE html>
<html lang="${options.language}" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(options.subject)}</title>
<style>
  @media (max-width: 620px) { .card { padding: 28px 22px !important; } .outer { padding: 12px !important; } }
  a { color: #0369A1; }
</style>
</head>
<body style="margin:0;padding:0;background:${C.page};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(options.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.page};">
<tr><td class="outer" align="center" style="padding:28px 16px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;">
    <tr><td style="background:${C.navy};background-image:linear-gradient(135deg,${C.navy} 0%,${C.navy2} 100%);border-radius:16px 16px 0 0;padding:20px 32px 18px;">
      ${LOGO_HTML}
      <div style="font-family:${FONT};font-size:12px;letter-spacing:1px;color:#CBD5E1;padding-top:12px;">${escapeHtml(tagline)}</div>
    </td></tr>
    <tr><td style="height:4px;background:${C.sky};background-image:linear-gradient(90deg,${C.ice} 0%,${C.sky} 55%,${C.orange} 100%);font-size:0;line-height:0;">&nbsp;</td></tr>
    <tr><td class="card" style="background:#FFFFFF;padding:36px 32px 18px;border-radius:0 0 16px 16px;">
${contentHtml}
    </td></tr>
    <tr><td style="padding:22px 12px 8px;text-align:center;font-family:${FONT};font-size:13px;line-height:1.6;color:${C.muted};">
      ${escapeHtml(f.callUs)}: <a href="tel:${COMPANY.phoneE164}" style="color:${C.muted};font-weight:700;">${COMPANY.phone}</a> · <a href="${COMPANY.websiteUrl}" style="color:${C.muted};">${COMPANY.website}</a><br>
      ${escapeHtml(COMPANY.legalName)} · ${escapeHtml(COMPANY.city)}<br>
      <span style="color:#64748B;">${escapeHtml(options.audience === 'staff' ? f.staff : f.customer)}</span>
    </td></tr>
  </table>
</td></tr>
</table>
</body>
</html>`;
}

/** One-line subject or push title; a label left without its value loses the trailing colon. */
export function renderSubject(template: string, vars: TemplateVars, language: Language): string {
  return renderPlain(template, vars, language, false)
    .replace(/\s*\n\s*/g, ' ')
    .replace(/[\s:]+$/, '');
}

/** Renders a template for one channel. */
export function renderMessage(
  channel: NotificationChannel,
  template: TemplateText,
  vars: TemplateVars,
  options: { language: Language; audience: 'customer' | 'staff' },
): RenderedMessage {
  const { language } = options;
  if (channel === 'sms') {
    return { subject: null, body: toSmsAlphabet(renderPlain(template.body, vars, language)), html: null };
  }
  const subject = template.subject ? renderSubject(template.subject, vars, language) : null;
  if (channel === 'push') {
    return { subject, body: renderPlain(template.body, vars, language).replace(/\s*\n\s*/g, ' '), html: null };
  }
  const blocks = renderEmailBlocks(template.body, vars, language);
  const text = blocksToText(blocks);
  const firstParagraph = blocks.find((b) => b.kind === 'paragraph');
  const preheader = firstParagraph && firstParagraph.kind === 'paragraph' ? firstParagraph.lines.join(' ') : (subject ?? '');
  const html = emailLayout(blocksToHtml(blocks), {
    language,
    subject: subject ?? COMPANY.name,
    preheader: preheader.slice(0, 140),
    audience: options.audience,
  });
  return { subject, body: text, html };
}
