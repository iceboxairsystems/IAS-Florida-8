/**
 * Message providers used only by the worker's outbox processor. Request
 * handlers never call these: they queue messages with notify().
 */

/**
 * A provider failure.
 * - `permanent`: retrying won't help (invalid number, recipient opted out, bad address).
 * - `invalidToken`: the push token is dead; the device registration is removed.
 * - `notConfigured`: this channel has no credentials; the message is skipped, not failed.
 */
export class ProviderError extends Error {
  readonly permanent: boolean;
  readonly invalidToken: boolean;
  readonly notConfigured: boolean;

  constructor(message: string, options: { permanent?: boolean; invalidToken?: boolean; notConfigured?: boolean } = {}) {
    super(message);
    this.name = 'ProviderError';
    this.permanent = options.permanent ?? false;
    this.invalidToken = options.invalidToken ?? false;
    this.notConfigured = options.notConfigured ?? false;
  }
}

export interface SendResult {
  providerMessageId: string;
}

export interface SmsMessage {
  /** E.164 */
  to: string;
  body: string;
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string | null;
}

export interface PushMessage {
  token: string;
  platform: 'ios' | 'android';
  /** Which app registered the token (they have different bundle ids). */
  app: 'team' | 'client';
  title: string;
  body: string;
  /** Small string map for the app to open the right screen. */
  data: Record<string, string>;
}

export interface SmsProvider {
  readonly name: string;
  send(message: SmsMessage): Promise<SendResult>;
}

export interface EmailProvider {
  readonly name: string;
  send(message: EmailMessage): Promise<SendResult>;
}

export interface PushProvider {
  readonly name: string;
  send(message: PushMessage): Promise<SendResult>;
  /** Closes open connections (APNs keeps one HTTP/2 connection). */
  close?(): void;
}

export interface Providers {
  sms: SmsProvider;
  email: EmailProvider;
  push: PushProvider;
}

/** The logging surface providers and jobs need (pino and Fastify loggers both fit). */
export interface Logger {
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Masks a phone or email for logs: +1786•••7744, j•••@example.com */
export function maskDestination(value: string): string {
  if (value.includes('@')) {
    const [user, domain] = value.split('@');
    return `${(user ?? '').slice(0, 1)}•••@${domain ?? ''}`;
  }
  if (value.length > 12) return `${value.slice(0, 6)}…${value.slice(-4)}`;
  return value.length > 6 ? `${value.slice(0, value.length - 7)}•••${value.slice(-4)}` : '•••';
}
