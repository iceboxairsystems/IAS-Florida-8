/**
 * Twilio SMS over the REST API with fetch (no SDK).
 * POST https://api.twilio.com/2010-04-01/Accounts/{AccountSid}/Messages.json
 * Auth: HTTP Basic (Account SID : Auth Token). Sends through the Messaging
 * Service when TWILIO_MESSAGING_SERVICE_SID is set (recommended: it carries
 * the A2P 10DLC registration and opt-out handling), otherwise from
 * TWILIO_FROM_NUMBER.
 */
import { ProviderError, type FetchLike, type SmsProvider } from './types';

export interface TwilioOptions {
  accountSid: string;
  authToken: string;
  messagingServiceSid?: string | undefined;
  fromNumber?: string | undefined;
  /** Optional URL Twilio calls with delivery updates. */
  statusCallbackUrl?: string | undefined;
  fetch?: FetchLike;
  baseUrl?: string;
  timeoutMs?: number;
}

/**
 * Twilio error codes where retrying is pointless: invalid or unreachable
 * number, landline, recipient replied STOP, region not enabled, bad sender.
 */
const PERMANENT_CODES = new Set([21211, 21212, 21214, 21217, 21219, 21401, 21407, 21408, 21606, 21610, 21612, 21614, 21635, 30004, 30005, 30006, 30007]);

export function createTwilioSms(options: TwilioOptions): SmsProvider {
  if (!options.accountSid || !options.authToken) throw new Error('Twilio needs TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN');
  if (!options.messagingServiceSid && !options.fromNumber) {
    throw new Error('Twilio needs TWILIO_MESSAGING_SERVICE_SID (recommended) or TWILIO_FROM_NUMBER');
  }
  const doFetch: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const base = options.baseUrl ?? 'https://api.twilio.com';
  const url = `${base}/2010-04-01/Accounts/${encodeURIComponent(options.accountSid)}/Messages.json`;
  const auth = `Basic ${Buffer.from(`${options.accountSid}:${options.authToken}`).toString('base64')}`;

  return {
    name: 'twilio',
    async send(message) {
      const form = new URLSearchParams({ To: message.to, Body: message.body });
      if (options.messagingServiceSid) form.set('MessagingServiceSid', options.messagingServiceSid);
      else form.set('From', options.fromNumber!);
      if (options.statusCallbackUrl) form.set('StatusCallback', options.statusCallbackUrl);

      let response: Response;
      try {
        response = await doFetch(url, {
          method: 'POST',
          headers: { Authorization: auth, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
          body: form.toString(),
          signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
        });
      } catch (err) {
        throw new ProviderError(`Twilio request failed: ${(err as Error).message}`);
      }
      const data = (await response.json().catch(() => null)) as { sid?: string; code?: number; message?: string } | null;
      if (response.ok && data?.sid) return { providerMessageId: data.sid };

      const code = data?.code;
      const detail = `Twilio ${response.status}${code ? ` (code ${code})` : ''}: ${data?.message ?? response.statusText}`;
      const permanent =
        (code !== undefined && PERMANENT_CODES.has(code)) ||
        (response.status >= 400 && response.status < 500 && response.status !== 429 && response.status !== 408);
      throw new ProviderError(detail, { permanent });
    },
  };
}
