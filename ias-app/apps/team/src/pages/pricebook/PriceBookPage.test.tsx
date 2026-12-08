/**
 * The price book screen through the real router, with the API mocked at fetch():
 * grouped by category and subcategory, collapsible, instant search, and costs,
 * margins and internal notes only for the owner.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { UiProvider } from '@ias/ui';
import type { PriceBookItemDto, StaffRole, StaffWho } from '@ias/shared';
import { routes } from '../../App';
import { officeDictionaries } from '../../i18n';

const who = (role: StaffRole): StaffWho => ({
  kind: 'staff',
  id: `id-${role}`,
  name: 'Luis Herrera',
  email: `${role}@example.com`,
  role,
  language: 'en',
  permissions: [],
  mfa: { required: role !== 'technician', enabled: true, pending: false, recoveryCodesLeft: 10 },
});

const item = (overrides: Partial<PriceBookItemDto> & Pick<PriceBookItemDto, 'id' | 'code' | 'name' | 'category'>): PriceBookItemDto => ({
  nameEs: null,
  description: null,
  descriptionEs: null,
  subcategory: null,
  unit: 'each',
  unitPriceCents: 1000,
  unitCostCents: null,
  taxable: false,
  memberDiscountEligible: true,
  active: true,
  sortOrder: 0,
  partNumber: null,
  internalNotes: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...overrides,
});

const ITEMS: PriceBookItemDto[] = [
  item({
    id: '1',
    code: 'M-0003',
    name: 'Dual Run Capacitor 45/5 MFD 440V',
    nameEs: 'Capacitor doble 45/5 MFD 440V',
    category: 'material',
    subcategory: 'Dual run capacitor',
    partNumber: 'PRCFD455A',
    unitPriceCents: 6743,
    unitCostCents: 2697,
    internalNotes: 'https://www.homedepot.com/p/336140760',
  }),
  item({ id: '2', code: 'M-0005', name: 'Contactor 2-Pole 30A 24V', category: 'material', subcategory: 'Contactor', partNumber: 'C230A', unitPriceCents: 3695, unitCostCents: 1478 }),
  item({ id: '3', code: 'S-0077', name: 'Replace Blower Motor', nameEs: 'Cambio de motor del soplador', category: 'repair', subcategory: 'Blower Motors', unitPriceCents: 90950, unitCostCents: 19632 }),
  item({ id: '4', code: 'S-9041', name: 'Compressor Replacement (quote on site)', category: 'repair', subcategory: 'Major Components', unitPriceCents: 0, unitCostCents: 12000 }),
];

/** What the API sends to someone who may not see costs or internal notes. */
function withoutSecrets(items: PriceBookItemDto[]): PriceBookItemDto[] {
  return items.map((i) => {
    const copy: PriceBookItemDto = { ...i };
    delete copy.unitCostCents;
    delete copy.internalNotes;
    return copy;
  });
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function mockApi(role: StaffRole) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost');
    if (url.pathname === '/api/v1/auth/me') return json(200, { who: who(role), next: 'done' });
    if (url.pathname === '/api/v1/team/pricebook') {
      return json(200, { items: role === 'owner' ? ITEMS : withoutSecrets(ITEMS), nextCursor: null });
    }
    if (url.pathname === '/api/v1/team/settings') return json(404, { error: { code: 'not_found', message: 'Not found' } });
    return json(200, { items: [], nextCursor: null });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** Current text of a labelled input or textarea. */
function fieldValue(label: RegExp): string {
  return (screen.getByLabelText(label) as HTMLInputElement | HTMLTextAreaElement).value;
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: ['/pricebook'] });
  render(
    <QueryClientProvider client={queryClient}>
      <UiProvider dictionaries={officeDictionaries} defaultLanguage="en">
        <RouterProvider router={router} />
      </UiProvider>
    </QueryClientProvider>,
  );
  return router;
}

beforeEach(() => {
  window.localStorage.setItem('ias.language', 'en');
  window.localStorage.setItem('ias.session', '1');
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PriceBookPage', () => {
  it('groups items by category and subcategory with counts, and shows costs and margins to the owner', async () => {
    mockApi('owner');
    renderPage();
    const materials = await screen.findByRole('button', { name: /Materials.*2 items/ });
    expect(materials.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: /^Repair/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Dual run capacitor/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Blower Motors/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open Dual Run Capacitor 45/5 MFD 440V' })).toBeTruthy();
    expect(screen.getByText('Showing 4 of 4 items')).toBeTruthy();
    expect(screen.getByText('Costs and margins are visible only to you.')).toBeTruthy();
    expect(screen.getAllByText(/^Margin/).length).toBe(4);
    expect(screen.getByText('Quote on site')).toBeTruthy();
    expect(screen.getByText(/P\/N PRCFD455A/)).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Has internal notes' })).toBeTruthy();
  });

  it('collapses and expands a category', async () => {
    mockApi('owner');
    renderPage();
    const materials = await screen.findByRole('button', { name: /Materials/ });
    fireEvent.click(materials);
    expect(materials.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: 'Open Contactor 2-Pole 30A 24V' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Open Replace Blower Motor' })).toBeTruthy();
    fireEvent.click(materials);
    expect(screen.getByRole('button', { name: 'Open Contactor 2-Pole 30A 24V' })).toBeTruthy();
  });

  it('searches by part number instantly and clears back', async () => {
    mockApi('owner');
    const router = renderPage();
    await screen.findByRole('button', { name: /Materials/ });
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'c230a' } });
    await waitFor(() => expect(screen.getByText('Showing 1 of 4 items')).toBeTruthy());
    expect(router.state.location.search).toBe('?q=c230a');
    expect(screen.getByRole('button', { name: 'Open Contactor 2-Pole 30A 24V' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Repair/ })).toBeNull();
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'nothing-here' } });
    expect(await screen.findByText('No items match your search')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show all items' }));
    await waitFor(() => expect(screen.getByText('Showing 4 of 4 items')).toBeTruthy());
  });

  it('opens an item in the sheet with the internal notes for the owner', async () => {
    mockApi('owner');
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Open Dual Run Capacitor 45/5 MFD 440V' }));
    expect(await screen.findByRole('heading', { name: 'Edit item' })).toBeTruthy();
    expect(fieldValue(/Part number/)).toBe('PRCFD455A');
    expect(fieldValue(/Subcategory/)).toBe('Dual run capacitor');
    expect(fieldValue(/Internal notes/)).toBe('https://www.homedepot.com/p/336140760');
  });

  it('hides costs, margins and internal notes from a dispatcher', async () => {
    mockApi('dispatcher');
    renderPage();
    await screen.findByRole('button', { name: 'Open Dual Run Capacitor 45/5 MFD 440V' });
    expect(screen.queryByText('Costs and margins are visible only to you.')).toBeNull();
    expect(screen.queryByText(/^Margin/)).toBeNull();
    expect(screen.queryByRole('img', { name: 'Has internal notes' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open Dual Run Capacitor 45/5 MFD 440V' }));
    expect(await screen.findByRole('heading', { name: 'Dual Run Capacitor 45/5 MFD 440V' })).toBeTruthy();
    expect(screen.queryByLabelText(/Internal notes/)).toBeNull();
    expect(fieldValue(/Part number/)).toBe('PRCFD455A');
  });
});
