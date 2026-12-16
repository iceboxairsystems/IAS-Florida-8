/**
 * Rules for templates the owner edits, and the sample values used for
 * previews, test messages and length checks.
 */
import {
  GLOBAL_TEMPLATE_VARS,
  NOTIFICATION_REQUIRED_VARS,
  NOTIFICATION_TEMPLATE_VARS,
  TEMPLATE_LIMITS,
  type Language,
  type NotificationChannel,
  type NotificationKey,
} from '@ias/shared';
import { globalTemplateVars } from '../company';
import { SECURITY_KEYS, STAFF_KEYS } from '../policy';
import { hasMalformedPlaceholder, placeholdersIn, renderMessage, smsInfo, type TemplateText } from './render';

/** Realistic values: long enough that a template passing the SMS length check also fits with real data. */
const SAMPLE_VARS: Record<Language, Record<string, string>> = {
  en: {
    customerName: 'Maria',
    staffName: 'Ana',
    inviterName: 'Luis Herrera',
    role: 'Technician',
    jobNumber: 'J-1042',
    summary: 'No cooling upstairs',
    date: 'Wednesday, December 30',
    time: '10:00 AM',
    window: '10:00 AM – 12:00 PM',
    address: '1420 SW 22nd St, Miami',
    technicianName: 'Carlos',
    workSummary: 'Replaced the run capacitor and cleaned the condensate drain. System cooling normally.',
    link: 'https://app.iasflorida.com/visits/3f2b8c1e-7a4d-4e9b-9c1f-2d6e8a0b5c47',
    amount: '$1,284.50',
    code: '482913',
    minutes: '10',
    estimateNumber: 'E-1007',
    title: 'Replace condenser fan motor',
    invoiceNumber: 'INV-1023',
    dueDate: 'Dec 15, 2026',
    validUntil: 'Dec 30, 2026',
    paidDate: 'Dec 1, 2026',
    paymentMethod: 'Visa ending in 4242',
    planName: 'Deep Freeze',
    endDate: 'Dec 31, 2026',
    reason: 'The card was declined',
    expiresText: '7 days',
    billingNote: "You'll find the details and your invoice in the IAS Florida app.",
  },
  es: {
    customerName: 'María',
    staffName: 'Ana',
    inviterName: 'Luis Herrera',
    role: 'Técnico',
    jobNumber: 'J-1042',
    summary: 'No enfría arriba',
    date: 'miércoles, 30 de diciembre',
    time: '10:00 a.m.',
    window: '10:00 a.m. – 12:00 p.m.',
    address: '1420 SW 22nd St, Miami',
    technicianName: 'Carlos',
    workSummary: 'Cambiamos el capacitor y limpiamos el drenaje. El equipo enfría normalmente.',
    link: 'https://app.iasflorida.com/visits/3f2b8c1e-7a4d-4e9b-9c1f-2d6e8a0b5c47',
    amount: '$1,284.50',
    code: '482913',
    minutes: '10',
    estimateNumber: 'E-1007',
    title: 'Cambio del motor del ventilador del condensador',
    invoiceNumber: 'INV-1023',
    dueDate: '15 dic 2026',
    validUntil: '30 dic 2026',
    paidDate: '1 dic 2026',
    paymentMethod: 'Visa terminada en 4242',
    planName: 'Deep Freeze',
    endDate: '31 dic 2026',
    reason: 'El banco rechazó la tarjeta',
    expiresText: '7 días',
    billingNote: 'Encontrarás los detalles y tu factura en la app de IAS Florida.',
  },
};

/** Sample values for every placeholder (plus the global ones) of a message. */
export function sampleVars(key: NotificationKey, language: Language): Record<string, string> {
  const vars: Record<string, string> = { ...globalTemplateVars() };
  for (const name of NOTIFICATION_TEMPLATE_VARS[key]) vars[name] = SAMPLE_VARS[language][name] ?? name;
  return vars;
}

export function allowedVars(key: NotificationKey): string[] {
  return [...NOTIFICATION_TEMPLATE_VARS[key], ...GLOBAL_TEMPLATE_VARS];
}

export function audienceOf(key: NotificationKey): 'customer' | 'staff' {
  return STAFF_KEYS.has(key) ? 'staff' : 'customer';
}

const MESSAGES: Record<Language, Record<string, (arg?: string) => string>> = {
  en: {
    unknown: (names) => `Unknown placeholder ${names}. Use only the variables listed for this message.`,
    malformed: () => 'Placeholders look like {{customerName}}: two braces, no spaces inside the name.',
    required: (names) => `Keep ${names}: this message doesn't work without it.`,
    smsSubject: () => 'Text messages have no subject.',
    subjectRequired: () => 'Write a subject.',
    titleRequired: () => 'Write a title.',
    tooLong: (max) => `Use at most ${max} characters.`,
    oneLine: () => 'Keep it on one line.',
    segments: (info) => `Too long for 2 text messages (${info}). Shorten it; emoji and some symbols lower the limit to 134 characters.`,
    stop: () => 'Text messages must tell people how to opt out, e.g. "Reply STOP to opt out."',
    sender: () => 'Text messages must say who is writing: include {{companyName}} or "IAS Florida".',
  },
  es: {
    unknown: (names) => `Variable desconocida ${names}. Usa solo las variables de este mensaje.`,
    malformed: () => 'Las variables se escriben así: {{customerName}}, con dos llaves y sin espacios en el nombre.',
    required: (names) => `Mantén ${names}: el mensaje no funciona sin eso.`,
    smsSubject: () => 'Los mensajes de texto no llevan asunto.',
    subjectRequired: () => 'Escribe el asunto.',
    titleRequired: () => 'Escribe el título.',
    tooLong: (max) => `Usa como máximo ${max} caracteres.`,
    oneLine: () => 'Escríbelo en una sola línea.',
    segments: (info) => `Demasiado largo para 2 mensajes de texto (${info}). Acórtalo; los emoji y algunos símbolos bajan el límite a 134 caracteres.`,
    stop: () => 'Los mensajes de texto deben decir cómo darse de baja, por ejemplo "Responde STOP para no recibir mensajes."',
    sender: () => 'Los mensajes de texto deben decir quién escribe: incluye {{companyName}} o "IAS Florida".',
  },
};

/**
 * Checks an edited template. Returns field errors ({ body: [...], subject: [...] }),
 * empty when the template can be saved. Messages are in the template's language
 * so the owner reads them next to the text they wrote.
 */
export function validateTemplate(
  key: NotificationKey,
  channel: NotificationChannel,
  language: Language,
  template: TemplateText,
): Record<string, string[]> {
  const m = MESSAGES[language];
  const errors: Record<string, string[]> = {};
  const add = (field: string, message: string) => (errors[field] ??= []).push(message);
  const limits = TEMPLATE_LIMITS[channel];
  const allowed = new Set(allowedVars(key));
  const subject = template.subject?.trim() ? template.subject : null;

  for (const [field, text] of [
    ['subject', subject ?? ''],
    ['body', template.body],
  ] as const) {
    if (hasMalformedPlaceholder(text)) add(field, m.malformed!());
    const unknown = placeholdersIn(text).filter((name) => !allowed.has(name));
    if (unknown.length) add(field, m.unknown!(unknown.map((n) => `{{${n}}}`).join(', ')));
  }

  const used = new Set([...placeholdersIn(template.body), ...placeholdersIn(subject ?? '')]);
  const missing = (NOTIFICATION_REQUIRED_VARS[key] ?? []).filter((name) => !used.has(name));
  if (missing.length) add('body', m.required!(missing.map((n) => `{{${n}}}`).join(', ')));

  if (template.body.length > limits.bodyMax) add('body', m.tooLong!(String(limits.bodyMax)));

  if (channel === 'sms') {
    if (subject) add('subject', m.smsSubject!());
    if (!/\{\{\s*companyName\s*\}\}|IAS Florida/i.test(template.body)) add('body', m.sender!());
    if (!SECURITY_KEYS.has(key) && !/\bSTOP\b/.test(template.body)) add('body', m.stop!());
    if (!errors.body) {
      const rendered = renderMessage('sms', { subject: null, body: template.body }, sampleVars(key, language), {
        language,
        audience: audienceOf(key),
      });
      const info = smsInfo(rendered.body);
      if (info.segments > (limits.maxSmsSegments ?? 2)) add('body', m.segments!(`${info.characters} ${info.encoding}`));
    }
  } else {
    if (!subject) add('subject', channel === 'push' ? m.titleRequired!() : m.subjectRequired!());
    else {
      if (limits.subjectMax && subject.length > limits.subjectMax) add('subject', m.tooLong!(String(limits.subjectMax)));
      if (/\n/.test(subject)) add('subject', m.oneLine!());
    }
    if (channel === 'push' && /\n/.test(template.body)) add('body', m.oneLine!());
  }
  return errors;
}
