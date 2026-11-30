/**
 * Builds the SMS, email and push providers from the configuration.
 * Fails fast (at worker start) when a real provider is selected without its credentials.
 */
import type { AppConfig } from '../../../config';
import { createConsoleEmail, createConsolePush, createConsoleSms } from './console';
import { createApnsSender, createDisabledPush, createFcmSender, createNativePush, decodeSecretText, parseServiceAccount } from './push';
import { createSmtpEmail } from './smtp';
import { createTwilioSms } from './twilio';
import type { Logger, Providers, PushProvider } from './types';

export * from './types';

export function createPushProvider(config: AppConfig, log: Logger): PushProvider {
  const production = config.NODE_ENV === 'production';
  switch (config.PUSH_PROVIDER ?? 'off') {
    case 'console':
      return createConsolePush(log, production);
    case 'native': {
      const ios =
        config.APNS_KEY_ID && config.APNS_TEAM_ID && config.APNS_PRIVATE_KEY
          ? createApnsSender({
              keyId: config.APNS_KEY_ID,
              teamId: config.APNS_TEAM_ID,
              privateKey: decodeSecretText(config.APNS_PRIVATE_KEY),
              topics: { client: config.APNS_CLIENT_BUNDLE_ID, team: config.APNS_TEAM_BUNDLE_ID },
              sandbox: config.APNS_SANDBOX ?? false,
            })
          : null;
      const android = config.FCM_SERVICE_ACCOUNT_JSON
        ? createFcmSender({ serviceAccount: parseServiceAccount(config.FCM_SERVICE_ACCOUNT_JSON) })
        : null;
      if (!ios) log.warn({}, 'PUSH_PROVIDER=native but APNS_* is incomplete: iPhone push will be skipped');
      if (!android) log.warn({}, 'PUSH_PROVIDER=native but FCM_SERVICE_ACCOUNT_JSON is missing: Android push will be skipped');
      return createNativePush({ ios, android });
    }
    default:
      return createDisabledPush();
  }
}

export function createProviders(config: AppConfig, log: Logger): Providers {
  const production = config.NODE_ENV === 'production';
  const sms =
    config.SMS_PROVIDER === 'twilio'
      ? createTwilioSms({
          accountSid: config.TWILIO_ACCOUNT_SID ?? '',
          authToken: config.TWILIO_AUTH_TOKEN ?? '',
          messagingServiceSid: config.TWILIO_MESSAGING_SERVICE_SID,
          fromNumber: config.TWILIO_FROM_NUMBER,
        })
      : createConsoleSms(log, production);
  const email =
    config.EMAIL_PROVIDER === 'smtp'
      ? createSmtpEmail({ smtpUrl: config.SMTP_URL ?? '', from: config.EMAIL_FROM })
      : createConsoleEmail(log, production);
  return { sms, email, push: createPushProvider(config, log) };
}
