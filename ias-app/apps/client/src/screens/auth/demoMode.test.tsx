/**
 * The sign-in copy follows the API: a real API promises (and sends) a 6-digit
 * code; a demo API (DEMO_SIGN_IN_WITHOUT_CODE) signs people in at once and sends
 * nothing, so the screens must not say "we send you a code" there, in either
 * language. The API calls are the same in both cases.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { UiProvider } from '@ias/ui';
import type * as BusinessApi from '../../api/business';
import { dictionaries } from '../../i18n';
import { RegisterScreen } from './Register';
import { SignInScreen } from './SignIn';
import { WelcomeScreen } from './Welcome';

const demo = vi.hoisted(() => ({ signInWithoutCode: false }));

vi.mock('../../api/business', async (importOriginal) => {
  const actual = await importOriginal<typeof BusinessApi>();
  return { ...actual, useBusiness: () => ({ ...actual.BUSINESS_DEFAULTS, signInWithoutCode: demo.signInWithoutCode }) };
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

function show(screenEl: React.ReactElement, language: 'en' | 'es' = 'en') {
  window.localStorage.setItem('ias.client.intro', '1'); // no intro splash in the way
  return render(
    <UiProvider dictionaries={dictionaries} defaultTheme="dark" language={language}>
      <MemoryRouter>{screenEl}</MemoryRouter>
    </UiProvider>,
  );
}

const mentionsCode = () => screen.queryByText(/send you a code|6-digit code|sign-in code|Send my code|te enviamos|código/i);

describe('sign-in copy on a real API (a code is sent)', () => {
  beforeEach(() => {
    demo.signInWithoutCode = false;
  });

  it('Welcome, Sign in and Create account talk about the code', () => {
    const welcome = show(<WelcomeScreen />);
    expect(screen.getByText('No password to remember. We send you a code.')).toBeTruthy();
    welcome.unmount();

    const signIn = show(<SignInScreen />);
    expect(screen.getByRole('button', { name: 'Send my code' })).toBeTruthy();
    expect(screen.getByText('We’ll send you a 6-digit code. No password needed.')).toBeTruthy();
    signIn.unmount();

    show(<RegisterScreen />);
    expect(screen.getByRole('button', { name: 'Create account' })).toBeTruthy();
    expect(screen.getByText('We’ll text your sign-in code here.')).toBeTruthy();
  });
});

describe('sign-in copy on a demo API (nobody receives anything)', () => {
  beforeEach(() => {
    demo.signInWithoutCode = true;
  });

  it('Welcome says it is a test version and that no message is sent', () => {
    show(<WelcomeScreen />);
    expect(screen.getByText('Test version: no text message or email is sent. You’re signed in right away.')).toBeTruthy();
    expect(mentionsCode()).toBeNull();
    // The way in is still "Sign in".
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeTruthy();
  });

  it('Sign in shows only "Sign in" and never promises a code', () => {
    show(<SignInScreen />);
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send my code' })).toBeNull();
    expect(screen.getByText('Test version: enter your phone or email and you’re in. No text message or email is sent.')).toBeTruthy();
    expect(mentionsCode()).toBeNull();
  });

  it('Create account reads "Create my account" and says no text message is sent', () => {
    show(<RegisterScreen />);
    expect(screen.getByRole('button', { name: 'Create my account' })).toBeTruthy();
    expect(screen.getByText('Test version: no text message is sent. You’re signed in right away.')).toBeTruthy();
    expect(screen.queryByText('We’ll text your sign-in code here.')).toBeNull();
  });

  it('says the same in Spanish', () => {
    const signIn = show(<SignInScreen />, 'es');
    expect(screen.getByRole('button', { name: 'Entrar' })).toBeTruthy();
    expect(screen.getByText('Versión de prueba: escribe tu teléfono o correo y entras. No se envía ningún mensaje de texto ni correo.')).toBeTruthy();
    expect(screen.queryByText(/Te enviamos un código|Enviar mi código/)).toBeNull();
    signIn.unmount();

    const register = show(<RegisterScreen />, 'es');
    expect(screen.getByRole('button', { name: 'Crear mi cuenta' })).toBeTruthy();
    expect(screen.getByText('Versión de prueba: no se envía ningún mensaje de texto. Entras directo.')).toBeTruthy();
    register.unmount();

    show(<WelcomeScreen />, 'es');
    expect(screen.getByText('Versión de prueba: no se envía ningún mensaje de texto ni correo. Entras directo.')).toBeTruthy();
  });
});
