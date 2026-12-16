/**
 * Session state for IAS Team.
 * - Web: the API keeps an HttpOnly cookie; we only ask GET /auth/me who is signed in.
 * - iPhone/Android: sign-in responses carry a token, stored with setSessionToken.
 * Any 401 from the API fires UNAUTHORIZED_EVENT (lib/api.ts) and sends the person to sign-in.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useI18n } from '@ias/ui';
import type { AuthSessionResponse, MeResponse, StaffWho } from '@ias/shared';
import { ApiError, UNAUTHORIZED_EVENT, api } from '../lib/api';
import { getSessionToken, setSessionToken } from '../lib/session';
import { isNative } from '../lib/platform';
import { unregisterPush } from '../push/push';
import { SIGNED_OUT, snapshotFrom, type AuthPhase, type AuthSnapshot } from './logic';

export interface AuthContextValue {
  phase: AuthPhase;
  who: StaffWho | null;
  /** Message shown on the sign-in screen after a forced sign-out. */
  notice: 'session_ended' | 'wrong_app' | null;
  signIn: (email: string, password: string) => Promise<AuthSnapshot>;
  /** After two-step verification, invite acceptance…: store the token and switch state. */
  applySession: (response: AuthSessionResponse) => Promise<AuthSnapshot>;
  refresh: () => Promise<AuthSnapshot>;
  signOut: () => Promise<void>;
  signOutEverywhere: () => Promise<void>;
  /** Update the cached profile after editing it (name, language). */
  patchWho: (patch: Partial<StaffWho>) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Non-secret hint that this browser holds a session cookie (the cookie itself is
 * HttpOnly). Without it we skip GET /auth/me on start: no pointless 401.
 */
const SESSION_HINT = 'ias.session';
function setSessionHint(on: boolean): void {
  try {
    if (on) localStorage.setItem(SESSION_HINT, '1');
    else localStorage.removeItem(SESSION_HINT);
  } catch {
    /* storage blocked: we'll just ask the API */
  }
}
async function mightHaveSession(): Promise<boolean> {
  if (isNative()) return Boolean(await getSessionToken());
  try {
    return localStorage.getItem(SESSION_HINT) === '1';
  } catch {
    return true;
  }
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** The signed-in staff member (only call below a RequireAuth route). */
export function useWho(): StaffWho {
  const { who } = useAuth();
  if (!who) throw new Error('useWho needs a signed-in session');
  return who;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthSnapshot>({ phase: 'loading', who: null });
  const [notice, setNotice] = useState<AuthContextValue['notice']>(null);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const { setLanguage } = useI18n();
  const phaseRef = useRef(state.phase);
  phaseRef.current = state.phase;
  const locationRef = useRef(location);
  locationRef.current = location;

  const load = useCallback(async (): Promise<AuthSnapshot> => {
    if (!(await mightHaveSession())) {
      setState(SIGNED_OUT);
      return SIGNED_OUT;
    }
    try {
      const me = await api.get<MeResponse>('/auth/me');
      const next = snapshotFrom(me);
      if (me.who.kind !== 'staff') {
        setNotice('wrong_app');
        await api.post('/auth/logout').catch(() => undefined);
      }
      setState(next);
      return next;
    } catch (error) {
      // The private demo's access gate is not a signed-out session: the API client reloads the page
      // to show the gate, and the session is still there afterwards.
      if (
        error instanceof ApiError &&
        error.status === 401 &&
        error.code !== 'demo_gate_required'
      ) {
        setSessionHint(false);
        setState(SIGNED_OUT);
        return SIGNED_OUT;
      }
      const failed: AuthSnapshot = { phase: 'error', who: null };
      setState(failed);
      return failed;
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Session ended somewhere (expired, revoked, signed out on another device).
  useEffect(() => {
    const onUnauthorized = (event: Event) => {
      const error = (event as CustomEvent<ApiError>).detail;
      if (error?.code === 'mfa_required') {
        void load();
        return;
      }
      if (phaseRef.current === 'signed_in') {
        setNotice('session_ended');
        setSessionHint(false);
        setState(SIGNED_OUT);
        queryClient.clear();
        void setSessionToken(null);
        const { pathname, search } = locationRef.current;
        navigate(`/sign-in?from=${encodeURIComponent(pathname + search)}`, { replace: true });
      }
    };
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, [load, navigate, queryClient]);

  const applySession = useCallback(async (response: AuthSessionResponse): Promise<AuthSnapshot> => {
    if (response.token) await setSessionToken(response.token);
    const next = snapshotFrom(response);
    setSessionHint(response.who.kind === 'staff');
    if (response.who.kind !== 'staff') {
      setNotice('wrong_app');
      await api.post('/auth/logout').catch(() => undefined);
      await setSessionToken(null);
    } else {
      setNotice(null);
    }
    setState(next);
    return next;
  }, []);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const response = await api.post<AuthSessionResponse>('/auth/staff/login', {
        email,
        password,
      });
      queryClient.clear();
      const next = await applySession(response);
      if (next.who) setLanguage(next.who.language);
      return next;
    },
    [applySession, queryClient, setLanguage],
  );

  const finishSignOut = useCallback(async () => {
    setSessionHint(false);
    await setSessionToken(null);
    queryClient.clear();
    setNotice(null);
    setState(SIGNED_OUT);
    navigate('/sign-in', { replace: true });
  }, [navigate, queryClient]);

  const signOut = useCallback(async () => {
    await unregisterPush();
    await api.post('/auth/logout').catch(() => undefined);
    await finishSignOut();
  }, [finishSignOut]);

  const signOutEverywhere = useCallback(async () => {
    await unregisterPush();
    await api.post('/auth/logout-all');
    await finishSignOut();
  }, [finishSignOut]);

  const patchWho = useCallback((patch: Partial<StaffWho>) => {
    setState((current) =>
      current.who ? { ...current, who: { ...current.who, ...patch } } : current,
    );
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      phase: state.phase,
      who: state.who,
      notice,
      signIn,
      applySession,
      refresh: load,
      signOut,
      signOutEverywhere,
      patchWho,
    }),
    [state, notice, signIn, applySession, load, signOut, signOutEverywhere, patchWho],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
