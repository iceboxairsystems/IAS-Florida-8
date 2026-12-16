/**
 * Who is signed in. The source of truth is GET /auth/me (the web session is an
 * HttpOnly cookie we can't read; native apps keep a token in Preferences).
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useQuery, useQueryClient, type QueryObserverResult } from '@tanstack/react-query';
import type { AuthNextStep, AuthSessionResponse, MeResponse, PortalWho } from '@ias/shared';
import { ApiError, api, UNAUTHORIZED_EVENT } from './api';
import { isNative } from './platform';
import { getSessionToken, setSessionToken } from './session';
import { unregisterPush } from '../push/push';

export type SessionStatus = 'loading' | 'signedOut' | 'pending' | 'active' | 'blocked' | 'error';

export interface SessionValue {
  status: SessionStatus;
  who: PortalWho | null;
  next: AuthNextStep | null;
  /** Store a successful sign-in (token on native, cached identity everywhere). */
  signedIn: (response: AuthSessionResponse) => Promise<void>;
  signOut: () => Promise<void>;
  /** Forget the session locally (after account deletion or a 401). `onPurpose`: the person chose to leave. */
  forget: (options?: { onPurpose?: boolean }) => Promise<void>;
  /**
   * The person signed out themselves (not an expired session): the app goes to
   * Welcome instead of asking to sign in again to come back to the same page.
   */
  signedOutOnPurpose: boolean;
  /** Ask the API again who is signed in (the result says whether it failed). */
  refresh: () => Promise<QueryObserverResult<MeResponse | null>>;
  /** Update the cached identity (e.g. after changing name or language). */
  patchWho: (patch: Partial<PortalWho>) => void;
}

export const ME_KEY = ['auth', 'me'] as const;

const SessionContext = createContext<SessionValue | null>(null);

/**
 * Web: the session cookie is HttpOnly, so we remember (not secret) that this
 * browser signed in. Without it we skip GET /auth/me and its expected 401.
 */
const HINT_KEY = 'ias.client.session';
function setHint(on: boolean): void {
  try {
    if (on) window.localStorage.setItem(HINT_KEY, '1');
    else window.localStorage.removeItem(HINT_KEY);
  } catch {
    /* storage blocked: we'll just ask the API */
  }
}
async function mayHaveSession(): Promise<boolean> {
  if (isNative()) return Boolean(await getSessionToken());
  try {
    return window.localStorage.getItem(HINT_KEY) === '1';
  } catch {
    return true;
  }
}

async function fetchMe(): Promise<MeResponse | null> {
  if (!(await mayHaveSession())) return null;
  try {
    return await api.get<MeResponse>('/auth/me');
  } catch (error) {
    // The private demo's access gate (its cookie expired or was cleared) is not a signed-out session:
    // the API client reloads the page to show the gate, and the session is still there afterwards.
    if (error instanceof ApiError && error.code === 'demo_gate_required') throw error;
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      setHint(false);
      return null;
    }
    throw error;
  }
}

/** Maps the API's answer to what the app should show. */
export function sessionStatusOf(
  me: MeResponse | null | undefined,
): Exclude<SessionStatus, 'loading' | 'error'> {
  if (!me || me.who.kind !== 'portal') return 'signedOut';
  switch (me.who.status) {
    case 'active':
      return me.who.customerId ? 'active' : 'pending';
    case 'pending':
      return 'pending';
    case 'rejected':
    case 'disabled':
      return 'blocked';
    case 'deleted':
      return 'signedOut';
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ME_KEY,
    queryFn: fetchMe,
    staleTime: 60_000,
    retry: (count, error) =>
      count < 2 && !(error instanceof ApiError && error.status < 500 && error.status !== 0),
  });

  const [signedOutOnPurpose, setSignedOutOnPurpose] = useState(false);

  const forget = useCallback(
    async (options: { onPurpose?: boolean } = {}) => {
      if (options.onPurpose) setSignedOutOnPurpose(true);
      setHint(false);
      await setSessionToken(null);
      await queryClient.cancelQueries();
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
      queryClient.setQueryData(ME_KEY, null);
    },
    [queryClient],
  );

  // Any 401 from the API means the session ended: show sign-in.
  useEffect(() => {
    const onUnauthorized = () => {
      if (queryClient.getQueryData(ME_KEY)) void forget();
    };
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, [forget, queryClient]);

  const signedIn = useCallback(
    async (response: AuthSessionResponse) => {
      setSignedOutOnPurpose(false);
      await setSessionToken(response.token ?? null);
      setHint(true);
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
      queryClient.setQueryData<MeResponse>(ME_KEY, { who: response.who, next: response.next });
    },
    [queryClient],
  );

  const signOut = useCallback(async () => {
    await unregisterPush();
    try {
      await api.post('/auth/logout');
    } catch {
      /* Signing out locally is what matters. */
    }
    await forget({ onPurpose: true });
  }, [forget]);

  const patchWho = useCallback(
    (patch: Partial<PortalWho>) => {
      queryClient.setQueryData<MeResponse | null>(ME_KEY, (old) =>
        old && old.who.kind === 'portal' ? { ...old, who: { ...old.who, ...patch } } : old,
      );
    },
    [queryClient],
  );

  const me = query.data;
  const status: SessionStatus = query.isPending
    ? 'loading'
    : query.isError && me === undefined
      ? 'error'
      : sessionStatusOf(me);
  const who = me && me.who.kind === 'portal' ? me.who : null;

  const value = useMemo<SessionValue>(
    () => ({
      status,
      who,
      next: me?.next ?? null,
      signedIn,
      signOut,
      forget,
      signedOutOnPurpose,
      refresh: () => query.refetch(),
      patchWho,
    }),
    [status, who, me?.next, signedIn, signOut, forget, signedOutOnPurpose, query, patchWho],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside <SessionProvider>');
  return value;
}
