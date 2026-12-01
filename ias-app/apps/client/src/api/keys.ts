/** TanStack Query keys. Everything under "portal" is cleared on sign-out. */
export const qk = {
  me: ['portal', 'me'] as const,
  home: ['portal', 'home'] as const,
  properties: ['portal', 'properties'] as const,
  equipment: (id: string) => ['portal', 'equipment', id] as const,
  visits: (scope: 'upcoming' | 'past') => ['portal', 'visits', scope] as const,
  visit: (id: string) => ['portal', 'visit', id] as const,
  requests: ['portal', 'requests'] as const,
  request: (id: string) => ['portal', 'request', id] as const,
  estimates: ['portal', 'estimates'] as const,
  estimate: (id: string) => ['portal', 'estimate', id] as const,
  invoices: ['portal', 'invoices'] as const,
  invoice: (id: string) => ['portal', 'invoice', id] as const,
  payments: ['portal', 'payments'] as const,
  paymentMethods: ['portal', 'payment-methods'] as const,
  memberships: ['portal', 'memberships'] as const,
  membership: (id: string) => ['portal', 'membership', id] as const,
};
