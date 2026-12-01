/**
 * Push notifications without SDKs.
 *
 * iPhone — Apple Push Notification service (APNs), token-based auth:
 *   needs an Apple Developer account ($99/year), an APNs key (.p8) with its
 *   Key ID, the Team ID and each app's bundle id. HTTP/2 to api.push.apple.com.
 * Android — Firebase Cloud Messaging HTTP v1:
 *   needs a Firebase project with both Android apps and a service account
 *   (JSON) allowed to send messages.
 *
 * Capacitor's push plugin hands the iPhone app an APNs token and the Android
 * app an FCM token; the platform sent at registration picks the sender.
 * Every payload carries `data.path` when the message is about a record with a
 * screen in the app (deepLinkPath): the apps open it when the person taps.
 */
import { createSign, sign as cryptoSign } from 'node:crypto';
import http2 from 'node:http2';
import { ProviderError, type FetchLike, type PushMessage, type PushProvider, type SendResult } from './types';

const b64url = (input: Buffer | string) => Buffer.from(input).toString('base64url');

/** Accepts PEM text (with real or escaped "\n" newlines) or base64 of the PEM / JSON. */
export function decodeSecretText(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('-----BEGIN') || trimmed.startsWith('{')) return trimmed.replace(/\\n/g, '\n');
  return Buffer.from(trimmed, 'base64').toString('utf8');
}

// ---------------------------------------------------------------- APNs

export interface ApnsOptions {
  keyId: string;
  teamId: string;
  /** Contents of the .p8 file (PEM). */
  privateKey: string;
  topics: { client?: string | undefined; team?: string | undefined };
  sandbox?: boolean;
  /** For tests: e.g. http://127.0.0.1:port (h2c). */
  origin?: string;
  timeoutMs?: number;
}

export function createApnsSender(options: ApnsOptions): PushProvider {
  const origin = options.origin ?? (options.sandbox ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com');
  let session: http2.ClientHttp2Session | null = null;
  let jwt: { token: string; at: number } | null = null;

  const providerToken = () => {
    const now = Math.floor(Date.now() / 1000);
    // Apple accepts a token for an hour and rejects refreshing more than every 20 minutes.
    if (jwt && now - jwt.at < 45 * 60) return jwt.token;
    const header = b64url(JSON.stringify({ alg: 'ES256', kid: options.keyId }));
    const claims = b64url(JSON.stringify({ iss: options.teamId, iat: now }));
    const signature = cryptoSign('sha256', Buffer.from(`${header}.${claims}`), { key: options.privateKey, dsaEncoding: 'ieee-p1363' });
    jwt = { token: `${header}.${claims}.${b64url(signature)}`, at: now };
    return jwt.token;
  };

  const getSession = () => {
    if (!session || session.closed || session.destroyed) {
      const s = http2.connect(origin);
      s.on('error', () => {
        if (session === s) session = null;
      });
      s.on('goaway', () => {
        if (session === s) session = null;
      });
      s.unref();
      session = s;
    }
    return session;
  };

  return {
    name: 'apns',
    close() {
      session?.close();
      session = null;
    },
    send(message: PushMessage): Promise<SendResult> {
      const topic = message.app === 'team' ? options.topics.team : options.topics.client;
      if (!topic) {
        return Promise.reject(new ProviderError(`No bundle id configured for the ${message.app} app`, { notConfigured: true }));
      }
      const payload = JSON.stringify({
        aps: { alert: { title: message.title, body: message.body }, sound: 'default' },
        ...message.data,
      });
      return new Promise<SendResult>((resolve, reject) => {
        let req: http2.ClientHttp2Stream;
        try {
          req = getSession().request({
            ':method': 'POST',
            ':path': `/3/device/${encodeURIComponent(message.token)}`,
            authorization: `bearer ${providerToken()}`,
            'apns-topic': topic,
            'apns-push-type': 'alert',
            'apns-priority': '10',
            'content-type': 'application/json',
          });
        } catch (err) {
          session = null;
          reject(new ProviderError(`APNs connection failed: ${(err as Error).message}`));
          return;
        }
        let status = 0;
        let apnsId = '';
        let body = '';
        req.setEncoding('utf8');
        req.setTimeout(options.timeoutMs ?? 10_000, () => {
          req.close(http2.constants.NGHTTP2_CANCEL);
          reject(new ProviderError('APNs timed out'));
        });
        req.on('response', (headers) => {
          status = Number(headers[':status'] ?? 0);
          apnsId = String(headers['apns-id'] ?? '');
        });
        req.on('data', (chunk: string) => (body += chunk));
        req.on('error', (err) => reject(new ProviderError(`APNs request failed: ${err.message}`)));
        req.on('end', () => {
          if (status === 200) return resolve({ providerMessageId: apnsId || 'apns' });
          const reason = (() => {
            try {
              return (JSON.parse(body) as { reason?: string }).reason ?? '';
            } catch {
              return '';
            }
          })();
          const invalidToken = status === 410 || reason === 'BadDeviceToken' || reason === 'Unregistered' || reason === 'DeviceTokenNotForTopic';
          const permanent = invalidToken || status === 400 || status === 403 || status === 413;
          reject(new ProviderError(`APNs ${status}${reason ? ` ${reason}` : ''}`, { permanent, invalidToken }));
        });
        req.end(payload);
      });
    },
  };
}

// ---------------------------------------------------------------- FCM

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

export function parseServiceAccount(json: string): ServiceAccount {
  const parsed = JSON.parse(decodeSecretText(json)) as Partial<ServiceAccount>;
  if (!parsed.project_id || !parsed.client_email || !parsed.private_key) {
    throw new Error('FCM_SERVICE_ACCOUNT_JSON must contain project_id, client_email and private_key');
  }
  return parsed as ServiceAccount;
}

export function createFcmSender(options: { serviceAccount: ServiceAccount; fetch?: FetchLike; timeoutMs?: number }): PushProvider {
  const sa = options.serviceAccount;
  const doFetch: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const tokenUri = sa.token_uri ?? 'https://oauth2.googleapis.com/token';
  let access: { token: string; expiresAt: number } | null = null;

  const accessToken = async (): Promise<string> => {
    if (access && Date.now() < access.expiresAt - 60_000) return access.token;
    const now = Math.floor(Date.now() / 1000);
    const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = b64url(
      JSON.stringify({
        iss: sa.client_email,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: tokenUri,
        iat: now,
        exp: now + 3600,
      }),
    );
    const signature = createSign('RSA-SHA256').update(`${header}.${claims}`).sign(sa.private_key);
    const res = await doFetch(tokenUri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${header}.${claims}.${b64url(signature)}`,
      }).toString(),
      signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    });
    const data = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
    if (!res.ok || !data?.access_token) throw new ProviderError(`Firebase auth failed (${res.status})`, { permanent: res.status === 400 });
    access = { token: data.access_token, expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000 };
    return access.token;
  };

  const sendOnce = async (message: PushMessage) => {
    const token = await accessToken();
    return doFetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/messages:send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: {
          token: message.token,
          notification: { title: message.title, body: message.body },
          data: message.data,
          android: { priority: 'HIGH', notification: { sound: 'default' } },
        },
      }),
      signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    });
  };

  return {
    name: 'fcm',
    async send(message) {
      let res: Response;
      try {
        res = await sendOnce(message);
        if (res.status === 401) {
          access = null;
          res = await sendOnce(message);
        }
      } catch (err) {
        if (err instanceof ProviderError) throw err;
        throw new ProviderError(`Firebase request failed: ${(err as Error).message}`);
      }
      const data = (await res.json().catch(() => null)) as {
        name?: string;
        error?: { status?: string; message?: string; details?: { errorCode?: string }[] };
      } | null;
      if (res.ok && data?.name) return { providerMessageId: data.name };
      const errorCode = data?.error?.details?.find((d) => d.errorCode)?.errorCode ?? data?.error?.status ?? '';
      const invalidToken =
        errorCode === 'UNREGISTERED' ||
        res.status === 404 ||
        (errorCode === 'INVALID_ARGUMENT' && /registration token/i.test(data?.error?.message ?? ''));
      const permanent = invalidToken || (res.status >= 400 && res.status < 500 && res.status !== 429);
      throw new ProviderError(`Firebase ${res.status} ${errorCode}`.trim(), { permanent, invalidToken });
    },
  };
}

// ---------------------------------------------------------------- Deep links

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Screen of each app for the record a message is about (`related` in notify()). */
const SCREENS: Record<PushMessage['app'], Record<string, (id: string) => string>> = {
  client: {
    job: (id) => `/visits/${id}`,
    estimate: (id) => `/estimates/${id}`,
    invoice: (id) => `/invoices/${id}`,
    payment: () => '/payments',
    membership: (id) => `/memberships/${id}`,
    portal_user: () => '/',
  },
  team: {
    // Technicians open /field/jobs/:id instead (the team app rewrites it for them).
    job: (id) => `/jobs/${id}`,
    estimate: (id) => `/estimates/${id}`,
    invoice: (id) => `/invoices/${id}`,
    membership: (id) => `/memberships/${id}`,
    customer: (id) => `/customers/${id}`,
    service_request: (id) => `/requests/${id}`,
    portal_user: () => '/registrations',
  },
};

/** Messages about no particular record that still have a natural screen. */
const KEY_SCREENS: Partial<Record<PushMessage['app'], Record<string, string>>> = {
  client: { maintenance_due: '/membership', membership_started: '/membership', membership_canceled: '/membership' },
};

/**
 * In-app path to open when the notification is tapped (`data.path`), e.g.
 * "/invoices/<id>", or null. Always an app-relative path, never a URL.
 */
export function deepLinkPath(app: PushMessage['app'], data: Record<string, string>): string | null {
  const { relatedType, relatedId, key } = data;
  if (relatedType && relatedId && UUID.test(relatedId)) {
    const screen = SCREENS[app][relatedType];
    if (screen) return screen(relatedId.toLowerCase());
  }
  return (key && KEY_SCREENS[app]?.[key]) ?? null;
}

/** Adds `path` to the payload (both APNs and Firebase carry `data` to the app). */
export function withDeepLink(message: PushMessage): PushMessage {
  if (message.data.path) return message;
  const path = deepLinkPath(message.app, message.data);
  return path ? { ...message, data: { ...message.data, path } } : message;
}

// ---------------------------------------------------------------- Dispatcher

/** Routes each message to the sender of its platform; a missing sender means "not configured" (skipped). */
export function createNativePush(senders: { ios: PushProvider | null; android: PushProvider | null }): PushProvider {
  return {
    name: 'native',
    close() {
      senders.ios?.close?.();
      senders.android?.close?.();
    },
    async send(message) {
      const sender = message.platform === 'ios' ? senders.ios : senders.android;
      if (!sender) {
        throw new ProviderError(
          message.platform === 'ios' ? 'Apple push is not configured (APNS_* settings)' : 'Android push is not configured (FCM_SERVICE_ACCOUNT_JSON)',
          { notConfigured: true },
        );
      }
      return sender.send(withDeepLink(message));
    },
  };
}

export function createDisabledPush(): PushProvider {
  return {
    name: 'off',
    async send() {
      throw new ProviderError('Push notifications are turned off (PUSH_PROVIDER)', { notConfigured: true });
    },
  };
}
