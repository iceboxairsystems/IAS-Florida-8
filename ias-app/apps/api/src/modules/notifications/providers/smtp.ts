/**
 * Email over SMTP with nodemailer (Postmark, Amazon SES, Resend, SMTP2GO...).
 * SMTP_URL example: smtps://USER:PASS@smtp.postmarkapp.com:465
 * Replies go to the office inbox.
 */
import nodemailer from 'nodemailer';
import { COMPANY } from '../company';
import { ProviderError, type EmailProvider } from './types';

export function createSmtpEmail(options: { smtpUrl: string; from: string; replyTo?: string }): EmailProvider {
  if (!options.smtpUrl) throw new Error('EMAIL_PROVIDER=smtp needs SMTP_URL');
  const transport = nodemailer.createTransport(options.smtpUrl);
  return {
    name: 'smtp',
    async send(message) {
      try {
        const info = await transport.sendMail({
          from: options.from,
          to: message.to,
          replyTo: options.replyTo ?? COMPANY.replyToEmail,
          subject: message.subject,
          text: message.text,
          ...(message.html ? { html: message.html } : {}),
        });
        return { providerMessageId: String(info.messageId ?? '') || 'smtp' };
      } catch (err) {
        const e = err as { message?: string; responseCode?: number; code?: string };
        // 5xx = rejected for good (bad mailbox, policy). 4xx and connection errors = try again later.
        const permanent = typeof e.responseCode === 'number' && e.responseCode >= 500;
        throw new ProviderError(`SMTP ${e.responseCode ?? e.code ?? 'error'}: ${e.message ?? 'send failed'}`.slice(0, 400), { permanent });
      }
    },
  };
}
