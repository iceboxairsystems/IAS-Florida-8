/**
 * Development providers: print messages to the log instead of sending them,
 * so you can sign in locally (the login code appears in the worker log).
 * The production configuration refuses these for SMS and email; even so, the
 * text is never logged when NODE_ENV=production.
 */
import { randomUUID } from 'node:crypto';
import type { EmailProvider, Logger, PushProvider, SmsProvider } from './types';
import { maskDestination } from './types';

export function createConsoleSms(log: Logger, production: boolean): SmsProvider {
  return {
    name: 'console',
    async send(message) {
      const id = `console-${randomUUID()}`;
      log.info(
        { channel: 'sms', to: production ? maskDestination(message.to) : message.to, body: production ? '[hidden]' : message.body, id },
        'SMS (console provider, not sent)',
      );
      return { providerMessageId: id };
    },
  };
}

export function createConsoleEmail(log: Logger, production: boolean): EmailProvider {
  return {
    name: 'console',
    async send(message) {
      const id = `console-${randomUUID()}`;
      log.info(
        {
          channel: 'email',
          to: production ? maskDestination(message.to) : message.to,
          subject: production ? '[hidden]' : message.subject,
          text: production ? '[hidden]' : message.text,
          id,
        },
        'Email (console provider, not sent)',
      );
      return { providerMessageId: id };
    },
  };
}

export function createConsolePush(log: Logger, production: boolean): PushProvider {
  return {
    name: 'console',
    async send(message) {
      const id = `console-${randomUUID()}`;
      log.info(
        {
          channel: 'push',
          platform: message.platform,
          app: message.app,
          title: production ? '[hidden]' : message.title,
          body: production ? '[hidden]' : message.body,
          id,
        },
        'Push (console provider, not sent)',
      );
      return { providerMessageId: id };
    },
  };
}
