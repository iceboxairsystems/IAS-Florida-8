/**
 * Booking warnings come from the API with a code and an English message: the
 * panel shows them in the app's language by code.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { UiProvider } from '@ias/ui';
import { DEFAULT_SETTINGS, type Language, type ScheduleWarningDto } from '@ias/shared';
import { officeDictionaries } from '../i18n';
import { ConflictPanel } from './ScheduleWarnings';

const warnings: ScheduleWarningDto[] = [
  { code: 'after_hours', message: 'This visit is outside regular hours, so the after-hours fee may apply' },
  { code: 'in_the_past', message: 'This window starts in the past' },
  { code: 'outside_emergency_dispatch', message: 'Emergency dispatch runs from 07:00 to 22:00' },
  // A code added to the API later: its message is shown as is.
  { code: 'brand_new' as ScheduleWarningDto['code'], message: 'Something new from the API' },
];

function renderPanel(language: Language) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ settings: DEFAULT_SETTINGS }), { status: 200, headers: { 'content-type': 'application/json' } })),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <UiProvider dictionaries={officeDictionaries} language={language}>
        <ConflictPanel conflicts={[]} warnings={warnings} />
      </UiProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('ConflictPanel warnings', () => {
  it('translates known codes to Spanish and keeps unknown ones', async () => {
    renderPanel('es');
    expect(screen.getByText('Atención')).toBeTruthy();
    expect(screen.getByText(/Esta visita es fuera del horario normal/)).toBeTruthy();
    expect(screen.getByText('Este horario empieza en el pasado')).toBeTruthy();
    expect(await screen.findByText(/^Fuera del horario de emergencias \(7/)).toBeTruthy();
    expect(screen.getByText('Something new from the API')).toBeTruthy();
    expect(screen.queryByText(/outside regular hours/)).toBeNull();
  });

  it('shows English text in English', () => {
    renderPanel('en');
    expect(screen.getByText('This visit is outside regular hours, so the after-hours fee may apply')).toBeTruthy();
    expect(screen.getByText(/^Outside emergency dispatch hours/)).toBeTruthy();
  });
});
