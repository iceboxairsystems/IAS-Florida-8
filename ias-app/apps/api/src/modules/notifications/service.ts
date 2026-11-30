/**
 * Public entry point other modules use to send automatic messages.
 * Owner: notifications agent (replace the body; keep the signature).
 *
 * Rules the implementation must follow:
 * - Resolve language, phone and email from the customer (or `to`).
 * - SMS only with recorded consent (customers.smsConsent / portal_users.smsConsent),
 *   except `login_code`, which the person just asked for.
 * - Skip (status "skipped" + reason) when the owner turned the template off.
 * - Insert into the `notifications` outbox inside the caller's transaction;
 *   the worker sends it. Never call SMS/email providers from a request.
 */
import type { Language, NotificationChannel, NotificationKey } from '@ias/shared';
import type { DbOrTx } from '../../db/client';

export interface NotifyInput {
  key: NotificationKey;
  /** Resolves destination, language and consent from the customer record. */
  customerId?: string;
  /** Send to a specific portal user instead of the customer's main contact. */
  portalUserId?: string;
  /** Explicit destination (login codes, staff). */
  to?: { phone?: string | null; email?: string | null; language?: Language };
  /** Values for {{placeholders}} in the template. */
  vars: Record<string, string | number>;
  /** Default: every enabled channel for this key. */
  channels?: NotificationChannel[];
  sendAfter?: Date;
  /** Same key twice = only the first is queued. */
  dedupeKey?: string;
  related?: { type: string; id: string };
}

export async function notify(_db: DbOrTx, _input: NotifyInput): Promise<void> {
  // Implemented by the notifications agent.
}
