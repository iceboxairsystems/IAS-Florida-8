/** Reads what the console providers "sent" (see outbox-runner.ts). */
import { readFileSync } from 'node:fs';
import { expect } from '@playwright/test';
import { MESSAGE_LOG } from './env';

export interface LoggedMessage {
  channel: 'sms' | 'email' | 'push';
  to?: string;
  body?: string;
  subject?: string;
  text?: string;
  at: string;
}

export function readMessages(): LoggedMessage[] {
  return readFileSync(MESSAGE_LOG, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as LoggedMessage & { channel?: string })
    .filter((m): m is LoggedMessage => m.channel === 'sms' || m.channel === 'email' || m.channel === 'push');
}

export function messagesTo(destination: string): LoggedMessage[] {
  return readMessages().filter((m) => m.to === destination);
}

/** Number of messages logged so far (take it before an action, then wait for newer ones). */
export function messageCount(): number {
  return readMessages().length;
}

/** Waits for a new 6-digit sign-in code sent to the phone or email after `since` messages. */
export async function waitForCode(destination: string, since: number): Promise<string> {
  let code = '';
  await expect
    .poll(
      () => {
        const fresh = readMessages().slice(since).filter((m) => m.to === destination);
        for (const m of fresh.reverse()) {
          const match = /\b(\d{6})\b/.exec(m.body ?? m.text ?? '');
          if (match) {
            code = match[1]!;
            return true;
          }
        }
        return false;
      },
      { message: `sign-in code for ${destination}`, timeout: 20_000 },
    )
    .toBe(true);
  return code;
}

/** Waits until a message to `destination` whose text matches `pattern` is logged after `since`. */
export async function waitForMessage(destination: string, pattern: RegExp, since = 0): Promise<LoggedMessage> {
  let found: LoggedMessage | undefined;
  await expect
    .poll(
      () => {
        found = readMessages()
          .slice(since)
          .find((m) => m.to === destination && pattern.test(`${m.subject ?? ''}\n${m.body ?? m.text ?? ''}`));
        return Boolean(found);
      },
      { message: `message to ${destination} matching ${pattern}`, timeout: 20_000 },
    )
    .toBe(true);
  return found!;
}
