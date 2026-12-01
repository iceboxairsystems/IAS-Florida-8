import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { can } from '@ias/shared';
import { useWho } from '../auth/AuthProvider';
import { isNative } from '../lib/platform';
import { teamPathFor } from './paths';
import { enablePush, listenForPush, saveDeviceToken, wasAsked } from './push';

/**
 * Mounted in the signed-in shell. iPhone/Android only (renders nothing).
 * Asks for notification permission once, after the first sign-in on the
 * phone; afterwards just keeps the token up to date. Tapping a notification
 * opens the screen it is about (also when the tap launched the app: the
 * plugin keeps that event until this listener is added).
 */
export function PushSetup() {
  const who = useWho();
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const officeRef = useRef(can(who.role, 'jobs.read_all'));
  officeRef.current = can(who.role, 'jobs.read_all');

  useEffect(() => {
    if (!isNative()) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    void (async () => {
      const cleanup = await listenForPush({
        onToken: (token) => void saveDeviceToken(token).catch(() => undefined),
        onOpen: (path) => void navigateRef.current(teamPathFor(path, officeRef.current)),
      });
      if (cancelled) {
        cleanup();
        return;
      }
      stop = cleanup;
      await enablePush({ ask: !(await wasAsked()) });
    })().catch(() => undefined);
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [who.id]);

  return null;
}
