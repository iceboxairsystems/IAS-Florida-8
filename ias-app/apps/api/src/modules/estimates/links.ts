/**
 * Links to the client app used in customer messages. The API sets the base
 * URL from its config at startup; services called from elsewhere (worker,
 * other modules) fall back to the environment, then the development default.
 */
let configuredBaseUrl: string | null = null;

export function setClientAppUrl(url: string): void {
  configuredBaseUrl = url.replace(/\/+$/, '');
}

export function clientAppUrl(): string {
  return (
    configuredBaseUrl ??
    process.env.PUBLIC_CLIENT_APP_URL ??
    'http://localhost:5173'
  ).replace(/\/+$/, '');
}

export function estimateLink(estimateId: string): string {
  return `${clientAppUrl()}/estimates/${estimateId}`;
}

export function invoiceLink(invoiceId: string): string {
  return `${clientAppUrl()}/invoices/${invoiceId}`;
}
