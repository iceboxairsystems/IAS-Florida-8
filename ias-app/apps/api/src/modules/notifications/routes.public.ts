/**
 * Public webhook: text messages customers send to our Twilio number.
 * POST /api/v1/webhooks/twilio/sms (application/x-www-form-urlencoded)
 *
 * Every request must carry a valid X-Twilio-Signature computed over
 * PUBLIC_API_URL + the request path. Handles STOP / START / HELP and answers
 * anything else with a short "call us" reply (at most once per 12 h per number).
 */
import type { FastifyPluginAsync } from 'fastify';
import { normalizeUsPhone } from '@ias/shared';
import { serviceUnavailable, forbidden } from '../../lib/errors';
import { classifyInbound, helpReply, languageForPhone, setSmsConsentByPhone, twiml, unmonitoredReply } from './inbound';
import { toSmsAlphabet } from './templates/render';
import { parseForm, validateTwilioSignature, type FormParams } from './twilio-signature';

const AUTO_REPLY_EVERY_MS = 12 * 60 * 60 * 1000;

const first = (params: FormParams, name: string): string => {
  const value = params[name];
  return (Array.isArray(value) ? value[0] : value) ?? '';
};

export const notificationsPublicRoutes: FastifyPluginAsync = async (app) => {
  const { db, config } = app.deps;
  /** Phones we recently auto-replied to (per process; avoids loops with other auto-responders). */
  const lastAutoReply = new Map<string, number>();

  // Twilio posts forms; parse them only inside this plugin.
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 64 * 1024 }, (_req, body, done) => {
    done(null, body);
  });

  app.post('/webhooks/twilio/sms', async (request, reply) => {
    const authToken = config.TWILIO_AUTH_TOKEN;
    const publicUrl = config.PUBLIC_API_URL;
    if (!authToken || !publicUrl) {
      request.log.error('Twilio webhook called but TWILIO_AUTH_TOKEN or PUBLIC_API_URL is not set');
      throw serviceUnavailable('Text messages are not set up');
    }
    const raw = typeof request.body === 'string' ? request.body : '';
    const params = parseForm(raw);
    const url = `${publicUrl.replace(/\/+$/, '')}${request.url}`;
    const signature = request.headers['x-twilio-signature'];
    if (!validateTwilioSignature(authToken, typeof signature === 'string' ? signature : undefined, url, params)) {
      request.log.warn('Rejected Twilio webhook with an invalid signature');
      throw forbidden('Invalid signature');
    }

    const phone = normalizeUsPhone(first(params, 'From'));
    reply.type('text/xml');
    if (!phone) return twiml();

    const keyword = classifyInbound(first(params, 'Body'), first(params, 'OptOutType') || undefined);
    if (keyword === 'stop' || keyword === 'start') {
      const change = await db.transaction((tx) => setSmsConsentByPhone(tx, phone, keyword === 'start', first(params, 'Body').trim() || keyword));
      request.log.info({ keyword, ...change }, 'SMS consent updated from a text reply');
      // Twilio confirms opt-out / opt-in itself.
      return twiml();
    }
    const language = await languageForPhone(db, phone);
    if (keyword === 'help') return twiml(toSmsAlphabet(helpReply(language)));

    const now = Date.now();
    const last = lastAutoReply.get(phone);
    if (last && now - last < AUTO_REPLY_EVERY_MS) return twiml();
    lastAutoReply.set(phone, now);
    if (lastAutoReply.size > 5000) lastAutoReply.clear();
    return twiml(toSmsAlphabet(unmonitoredReply(language)));
  });
};
