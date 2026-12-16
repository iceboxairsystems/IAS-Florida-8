/**
 * Auth flow and role-based navigation through the real router, with the API mocked at fetch().
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { UiProvider } from '@ias/ui';
import type { OfficeDashboardDto, StaffRole, StaffWho } from '@ias/shared';
import { routes } from '../App';
import { estimateDictionaries } from '../features/estimates';
import { fieldDictionaries } from '../features/field';
import { paymentsDictionaries } from '../features/payments';
import { mergeDictionaries, officeDictionaries } from '../i18n';

/** The same dictionaries main.tsx mounts, so field/estimate titles resolve like in the app. */
const dictionaries = mergeDictionaries(officeDictionaries, fieldDictionaries, estimateDictionaries, paymentsDictionaries);

const who = (role: StaffRole): StaffWho => ({
  kind: 'staff',
  id: `id-${role}`,
  name: role === 'owner' ? 'Luis Herrera' : role === 'dispatcher' ? 'Ana Morales' : 'Carlos Ruiz',
  email: `${role}@example.com`,
  role,
  language: 'en',
  permissions: [],
  mfa: { required: role !== 'technician', enabled: true, pending: false, recoveryCodesLeft: 10 },
});

const dashboard: OfficeDashboardDto = {
  kind: 'office',
  date: '2026-12-01',
  timezone: 'America/New_York',
  today: { total: 0, groups: [] },
  unscheduled: { count: 0, jobs: [] },
  unassigned: { count: 0, jobs: [] },
  serviceRequests: { newCount: 0, latest: [] },
  pendingRegistrations: { count: 0, latest: [] },
  estimatesAwaitingCustomer: { count: 0, latest: [] },
  unpaidInvoices: { count: 0, balanceCents: 0 },
  payments: null,
};

type Handler = (url: URL, init: RequestInit) => { status: number; body?: unknown } | undefined;

function json(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function mockApi(handler: Handler) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input), 'http://localhost');
    const hit = handler(url, init);
    if (hit) return json(hit.status, hit.body);
    if (url.pathname === '/api/v1/team/dashboard') return json(200, dashboard);
    // The dashboard's jobs trend reads the calendar: answer with its real (empty) shape.
    if (url.pathname === '/api/v1/team/calendar')
      return json(200, { from: url.searchParams.get('from') ?? '', to: url.searchParams.get('to') ?? '', jobs: [], technicians: [] });
    if (url.pathname === '/api/v1/team/settings') return json(404, { error: { code: 'not_found', message: 'Not found' } });
    return json(200, { items: [], nextCursor: null });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function renderApp(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <QueryClientProvider client={queryClient}>
      <UiProvider dictionaries={dictionaries} defaultLanguage="en">
        <RouterProvider router={router} />
      </UiProvider>
    </QueryClientProvider>,
  );
  return router;
}

const signedInAs = (role: StaffRole): Handler => (url) =>
  url.pathname === '/api/v1/auth/me' ? { status: 200, body: { who: who(role), next: 'done' } } : undefined;

beforeEach(() => {
  window.localStorage.setItem('ias.language', 'en');
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('sign-in flow', () => {
  it('sends signed-out people to the sign-in page without calling the API', async () => {
    const fetchMock = mockApi(() => undefined);
    const router = renderApp('/invoices');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy();
    expect(router.state.location.pathname).toBe('/sign-in');
    expect(router.state.location.search).toBe('?from=%2Finvoices');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('asks for the authenticator code after the password', async () => {
    const fetchMock = mockApi((url, init) =>
      url.pathname === '/api/v1/auth/staff/login' && init.method === 'POST'
        ? { status: 200, body: { who: { ...who('owner'), mfa: { required: true, enabled: true, pending: true, recoveryCodesLeft: 10 } }, next: 'mfa_verify', expiresAt: '2026-12-01T20:00:00Z' } }
        : undefined,
    );
    const router = renderApp('/sign-in');
    fireEvent.change(await screen.findByLabelText(/^Email/), { target: { value: 'Owner@Example.com ' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'correct horse battery' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Enter your code' })).toBeTruthy();
    expect(router.state.location.pathname).toBe('/two-step');
    const [, init] = fetchMock.mock.calls.find(([u]) => String(u).includes('/auth/staff/login'))!;
    expect(JSON.parse(String(init!.body))).toEqual({ email: 'owner@example.com', password: 'correct horse battery' });
    expect(window.localStorage.getItem('ias.session')).toBe('1');
  });

  it('shows the API message when the password is wrong', async () => {
    mockApi((url) =>
      url.pathname === '/api/v1/auth/staff/login' ? { status: 401, body: { error: { code: 'unauthorized', message: 'Wrong email or password' } } } : undefined,
    );
    renderApp('/sign-in');
    fireEvent.change(await screen.findByLabelText(/^Email/), { target: { value: 'owner@example.com' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Wrong email or password')).toBeTruthy();
  });

  it('asks for the email and password before calling the API, and sets the tab title', async () => {
    const fetchMock = mockApi(() => undefined);
    renderApp('/sign-in');
    await screen.findByRole('heading', { name: 'Sign in' });
    expect(document.title).toBe('Sign in · IAS Team');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter your email.')).toBeTruthy();
    expect(screen.getByText('Enter your password.')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the lock message with its retry time when the API locks the account (429)', async () => {
    mockApi((url) =>
      url.pathname === '/api/v1/auth/staff/login'
        ? { status: 429, body: { error: { code: 'rate_limited', message: 'Too many failed attempts. Try again in 15 minutes or reset your password.' } } }
        : undefined,
    );
    renderApp('/sign-in');
    fireEvent.change(await screen.findByLabelText(/^Email/), { target: { value: 'owner@example.com' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'wrong again' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Too many failed attempts. Try again in 15 minutes or reset your password.')).toBeTruthy();
  });

  it('sends a locked-out two-step attempt back to sign-in with the lock message', async () => {
    mockApi((url, init) => {
      if (url.pathname === '/api/v1/auth/staff/login' && init.method === 'POST')
        return { status: 200, body: { who: { ...who('owner'), mfa: { required: true, enabled: true, pending: true, recoveryCodesLeft: 10 } }, next: 'mfa_verify', expiresAt: '2026-12-01T20:00:00Z' } };
      if (url.pathname === '/api/v1/auth/staff/mfa/verify')
        return { status: 429, body: { error: { code: 'rate_limited', message: 'Too many wrong codes. Try again in 15 minutes.' } } };
      if (url.pathname === '/api/v1/auth/logout') return { status: 204 };
      return undefined;
    });
    const router = renderApp('/sign-in');
    fireEvent.change(await screen.findByLabelText(/^Email/), { target: { value: 'owner@example.com' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'correct horse battery' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('heading', { name: 'Enter your code' });
    expect(document.title).toBe('Two-step · IAS Team');
    fireEvent.change(screen.getByLabelText(/code/i), { target: { value: '123456' } });
    await waitFor(() => expect(router.state.location.pathname).toBe('/sign-in'));
    expect(await screen.findByText('Too many wrong codes. Try again in 15 minutes.')).toBeTruthy();
    expect(window.sessionStorage.getItem('ias.signInNotice')).toBeNull();
  });

  it('returns to sign-in when the session ends (401) and remembers the page', async () => {
    window.localStorage.setItem('ias.session', '1');
    let expired = false;
    mockApi((url) => {
      if (url.pathname === '/api/v1/auth/me') return { status: 200, body: { who: who('owner'), next: 'done' } };
      if (expired && url.pathname.startsWith('/api/v1/team/')) return { status: 401, body: { error: { code: 'unauthorized', message: 'Sign in again' } } };
      return undefined;
    });
    const router = renderApp('/today');
    await screen.findByRole('heading', { name: /Good (morning|afternoon|evening), Luis/ });
    expired = true;
    await router.navigate('/customers');
    await waitFor(() => expect(router.state.location.pathname).toBe('/sign-in'));
    expect(await screen.findByText('Your session ended. Sign in again.')).toBeTruthy();
  });
});

describe('role-based navigation', () => {
  beforeEach(() => window.localStorage.setItem('ias.session', '1'));

  it('lands the owner on Today with every office area', async () => {
    mockApi(signedInAs('owner'));
    const router = renderApp('/');
    await screen.findByRole('heading', { name: /Good (morning|afternoon|evening), Luis/ });
    expect(router.state.location.pathname).toBe('/today');
    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    for (const label of ['Schedule', 'Invoices', 'Reports', 'Team', 'Settings']) expect(nav.textContent).toContain(label);
  });

  it('hides owner-only areas from the dispatcher and blocks them by URL', async () => {
    mockApi(signedInAs('dispatcher'));
    const router = renderApp('/today');
    await screen.findByRole('heading', { name: /Ana/ });
    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    expect(nav.textContent).toContain('Schedule');
    expect(nav.textContent).not.toContain('Reports');
    expect(nav.textContent).not.toContain('Settings');
    await router.navigate('/settings');
    expect(await screen.findByText("You don't have access to this page")).toBeTruthy();
  });

  it('sends technicians to the field area', async () => {
    mockApi(signedInAs('technician'));
    const router = renderApp('/');
    await waitFor(() => expect(router.state.location.pathname).toBe('/field'));
    await waitFor(() => expect(document.title).toBe('My day · IAS Team'));
    await router.navigate('/today');
    expect(await screen.findByText("You don't have access to this page")).toBeTruthy();
    expect(document.title).toBe("You don't have access to this page · IAS Team");
  });
});
