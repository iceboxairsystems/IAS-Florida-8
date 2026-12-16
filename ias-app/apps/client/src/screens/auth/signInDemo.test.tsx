/**
 * The test version's sign-in (DEMO_SIGN_IN_WITHOUT_CODE): the API hands the code back, so the app
 * signs the person in by itself. Nothing may talk about sending or typing a code: neutral labels
 * ("Sign in with · Phone · Email"), "Signing in…" while it works, never the code screen, and a
 * failure is a message the person can recover from. A real API keeps the code wording and screen.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { UiProvider } from '@ias/ui';
import type * as BusinessApi from '../../api/business';
import type * as ApiModule from '../../lib/api';
import { ApiError } from '../../lib/api';
import { dictionaries } from '../../i18n';
import { SignInScreen, type SignInLocationState } from './SignIn';

const demo = vi.hoisted(() => ({ signInWithoutCode: true }));
const post = vi.hoisted(() => vi.fn());

vi.mock('../../api/business', async (importOriginal) => {
  const actual = await importOriginal<typeof BusinessApi>();
  return { ...actual, useBusiness: () => ({ ...actual.BUSINESS_DEFAULTS, signInWithoutCode: demo.signInWithoutCode }) };
});
vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return { ...actual, api: { ...actual.api, post } };
});
vi.mock('../../lib/auth', () => ({
  useSession: () => ({
    status: 'signedOut',
    who: null,
    next: null,
    signedIn: async () => {},
    signOut: async () => {},
    forget: () => {},
    patchWho: () => {},
    refresh: async () => null,
  }),
}));

const never = () => new Promise<never>(() => {});

function show(language: 'en' | 'es' = 'en', state?: SignInLocationState) {
  window.localStorage.setItem('ias.client.intro', '1');
  window.sessionStorage.clear();
  return render(
    <UiProvider dictionaries={dictionaries} defaultTheme="dark" language={language}>
      <MemoryRouter initialEntries={[{ pathname: '/sign-in', state }]}>
        <SignInScreen />
      </MemoryRouter>
    </UiProvider>,
  );
}

/** Routes the mocked POSTs: request-code and verify-code answers per test. */
function answer(requestCode: () => Promise<unknown>, verifyCode: () => Promise<unknown>) {
  post.mockImplementation((path: string) => (path.endsWith('/request-code') ? requestCode() : path.endsWith('/verify-code') ? verifyCode() : never()));
}

const codeScreenShown = () => screen.queryByText(/Enter your code|6-digit code|Escribe tu código|código de 6 dígitos/);

beforeEach(() => {
  post.mockReset();
  demo.signInWithoutCode = true;
});

describe('test version sign-in', () => {
  it('asks "Sign in with" Phone or Email, never how to send a code (English and Spanish)', () => {
    const en = show('en');
    expect(screen.getByText('Sign in with')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Phone' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Email' })).toBeTruthy();
    expect(screen.queryByText(/How should we send your code/)).toBeNull();
    expect(screen.queryByText(/Text me|Email me/)).toBeNull();
    en.unmount();

    show('es');
    expect(screen.getByText('Entrar con')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Teléfono' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Correo' })).toBeTruthy();
    expect(screen.queryByText(/Cómo te enviamos el código|Por texto|Por correo/)).toBeNull();
  });

  it('signs in from the same screen: "Signing in…" meanwhile, never the code screen', async () => {
    answer(async () => ({ ok: true, demoCode: '123456' }), never);
    show('en');
    fireEvent.change(screen.getByLabelText('Mobile phone'), { target: { value: '3055550110' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/auth/portal/verify-code', { phone: '+13055550110', code: '123456' }));
    expect(screen.getByRole('button', { name: /Signing in…/ })).toBeTruthy();
    expect(codeScreenShown()).toBeNull();
  });

  it('says "Entrando…" in Spanish while it signs in', async () => {
    answer(async () => ({ ok: true, demoCode: '123456' }), never);
    show('es');
    fireEvent.change(screen.getByLabelText('Teléfono celular'), { target: { value: '3055550110' } });
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    await waitFor(() => expect(screen.getByRole('button', { name: /Entrando…/ })).toBeTruthy());
    expect(codeScreenShown()).toBeNull();
  });

  it('turns a failure into a message on the same step, and the button tries again', async () => {
    answer(
      async () => ({ ok: true, demoCode: '123456' }),
      async () => {
        throw new ApiError(0, 'service_unavailable', 'offline');
      },
    );
    show('en');
    fireEvent.change(screen.getByLabelText('Mobile phone'), { target: { value: '3055550110' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByText('No connection. Check your internet and try again.')).toBeTruthy());
    expect(codeScreenShown()).toBeNull();
    // Recoverable: the same button works again.
    answer(async () => ({ ok: true, demoCode: '123456' }), never);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByRole('button', { name: /Signing in…/ })).toBeTruthy());
  });

  it('says plainly when no account uses that phone, instead of waiting for a code', async () => {
    answer(async () => ({ ok: true }), never);
    show('en');
    fireEvent.change(screen.getByLabelText('Mobile phone'), { target: { value: '3055550199' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByText(/No account uses this phone or email in the test version/)).toBeTruthy());
    expect(codeScreenShown()).toBeNull();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
  });

  it('from sign-up: "Signing in…", then the reason and "Try again" if it fails, never a code to type', async () => {
    let fail = true;
    answer(never, async () => {
      if (fail) throw new ApiError(500, 'internal', 'boom');
      return never();
    });
    show('en', {
      registered: { contact: { phone: '+13055550177' }, method: 'phone', value: '(305) 555-0177', demoCode: '654321' },
    });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('We couldn’t sign you in. Please try again.'));
    expect(codeScreenShown()).toBeNull();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByRole('button', { name: /Signing in…/ })).toBeTruthy());
    expect(post).toHaveBeenCalledWith('/auth/portal/verify-code', { phone: '+13055550177', code: '654321' });
  });
});

describe('real sign-in (unchanged)', () => {
  it('keeps the code wording and goes to the code screen', async () => {
    demo.signInWithoutCode = false;
    answer(async () => ({ ok: true }), never);
    show('en');
    expect(screen.getByText('How should we send your code?')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Text me' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Email me' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Mobile phone'), { target: { value: '3055550110' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send my code' }));
    await waitFor(() => expect(screen.getByText('Enter your code')).toBeTruthy());
    expect(post).not.toHaveBeenCalledWith('/auth/portal/verify-code', expect.anything());
  });
});
