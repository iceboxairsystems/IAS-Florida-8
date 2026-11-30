/**
 * Replies customers text to our number: opt-out (STOP), opt-in (START) and
 * HELP keywords. Consent changes apply to every customer, contact and portal
 * user with that phone, are audited, and STOP cancels queued texts to it.
 *
 * Twilio (Advanced Opt-Out / default handling) also blocks delivery after STOP
 * at their side; this keeps our records in sync so we never even queue them.
 */
import { and, eq, isNull } from 'drizzle-orm';
import type { Language } from '@ias/shared';
import type { DbOrTx } from '../../db/client';
import { customerContacts, customers, portalUsers } from '../../db/schema';
import { auditSystem } from '../../lib/audit';
import { COMPANY } from './company';
import { cancelQueuedSms } from './service';

export type InboundKeyword = 'stop' | 'start' | 'help' | 'other';

/** Opt-out words carriers expect (CTIA) plus common Spanish ones; the whole message must be the word. */
const STOP_WORDS = new Set(['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT', 'OPTOUT', 'REVOKE', 'PARAR', 'PARA', 'ALTO', 'BAJA', 'CANCELAR', 'DETENER']);
const START_WORDS = new Set(['START', 'UNSTOP', 'SUBSCRIBE', 'COMENZAR', 'REANUDAR']);
const HELP_WORDS = new Set(['HELP', 'INFO', 'AYUDA']);

export function classifyInbound(body: string, optOutType?: string): InboundKeyword {
  const type = optOutType?.trim().toUpperCase();
  if (type === 'STOP') return 'stop';
  if (type === 'START') return 'start';
  if (type === 'HELP') return 'help';
  const word = body
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z ]/g, '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  if (STOP_WORDS.has(word)) return 'stop';
  if (START_WORDS.has(word)) return 'start';
  if (HELP_WORDS.has(word)) return 'help';
  return 'other';
}

export interface ConsentChange {
  customers: number;
  contacts: number;
  portalUsers: number;
  canceledMessages: number;
}

/** Sets text-message consent for every record with this phone and audits each change. */
export async function setSmsConsentByPhone(
  db: DbOrTx,
  phone: string,
  consent: boolean,
  keyword: string,
  now: Date = new Date(),
): Promise<ConsentChange> {
  const action = consent ? 'customer.sms_opt_in' : 'customer.sms_opt_out';
  const metadata = { source: 'sms_keyword', keyword: keyword.slice(0, 20) };

  const changedCustomers = await db
    .update(customers)
    .set({ smsConsent: consent, smsConsentAt: now, smsConsentSource: 'sms_keyword' })
    .where(and(eq(customers.phone, phone), eq(customers.smsConsent, !consent)))
    .returning({ id: customers.id });
  const changedContacts = await db
    .update(customerContacts)
    .set({ smsConsent: consent, smsConsentAt: now })
    .where(and(eq(customerContacts.phone, phone), eq(customerContacts.smsConsent, !consent)))
    .returning({ id: customerContacts.id });
  const changedUsers = await db
    .update(portalUsers)
    .set({ smsConsent: consent, smsConsentAt: now })
    .where(and(eq(portalUsers.phone, phone), eq(portalUsers.smsConsent, !consent), isNull(portalUsers.deletedAt)))
    .returning({ id: portalUsers.id });

  for (const row of changedCustomers) await auditSystem(db, 'system', { action, entityType: 'customer', entityId: row.id, metadata });
  for (const row of changedContacts) await auditSystem(db, 'system', { action, entityType: 'customer_contact', entityId: row.id, metadata });
  for (const row of changedUsers) await auditSystem(db, 'system', { action, entityType: 'portal_user', entityId: row.id, metadata });

  const canceledMessages = consent ? 0 : await cancelQueuedSms(db, phone);
  return {
    customers: changedCustomers.length,
    contacts: changedContacts.length,
    portalUsers: changedUsers.length,
    canceledMessages,
  };
}

/** The language of whoever owns this phone, when all records agree. */
export async function languageForPhone(db: DbOrTx, phone: string): Promise<Language | null> {
  const found = new Set<Language>();
  for (const r of await db.select({ l: customers.language }).from(customers).where(eq(customers.phone, phone))) found.add(r.l);
  for (const r of await db.select({ l: portalUsers.language }).from(portalUsers).where(and(eq(portalUsers.phone, phone), isNull(portalUsers.deletedAt))))
    found.add(r.l);
  for (const r of await db.select({ l: customerContacts.language }).from(customerContacts).where(eq(customerContacts.phone, phone)))
    found.add(r.l);
  return found.size === 1 ? [...found][0]! : null;
}

const HELP_TEXT: Record<Language, string> = {
  en: `${COMPANY.name}: AC service alerts. Call ${COMPANY.phone} or visit ${COMPANY.website}. Msg & data rates may apply. Reply STOP to opt out.`,
  es: `${COMPANY.name}: avisos de tu servicio de aire acondicionado. Llama al ${COMPANY.phone} o visita ${COMPANY.website}. Pueden aplicar tarifas de mensajes y datos. Responde STOP para no recibir mensajes.`,
};

const UNMONITORED_TEXT: Record<Language, string> = {
  en: `${COMPANY.name}: This number doesn't receive replies. Please call us at ${COMPANY.phone}. Reply STOP to opt out.`,
  es: `${COMPANY.name}: Este numero no recibe respuestas. Llamanos al ${COMPANY.phone}. Responde STOP para no recibir mensajes.`,
};

export function helpReply(language: Language | null): string {
  return language ? HELP_TEXT[language] : `${HELP_TEXT.en}\n${HELP_TEXT.es}`;
}

export function unmonitoredReply(language: Language | null): string {
  return language ? UNMONITORED_TEXT[language] : `${UNMONITORED_TEXT.en}\n${UNMONITORED_TEXT.es}`;
}

/** TwiML response, optionally with one reply message. */
export function twiml(message?: string): string {
  const escaped = message
    ?.replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${escaped ? `<Message>${escaped}</Message>` : ''}</Response>`;
}
