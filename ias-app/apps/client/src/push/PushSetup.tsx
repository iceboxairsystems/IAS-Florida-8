import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { useSession } from '../lib/auth';
import { isNative } from '../lib/platform';
import { listenForPush, refreshPush, saveDeviceToken } from './push';

/**
 * Mounted in the signed-in layout. iPhone/Android only (renders nothing).
 * Never asks for permission here (see push.ts); it only keeps the token up to
 * date when notifications were allowed, and opens the screen a tapped
 * notification is about (also when the tap launched the app: the plugin keeps
 * that event until this listener is added).
 */
export function PushSetup() {
  const personId = useSession().who?.id ?? null;
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  useEffect(() => {
    if (!isNative() || !personId) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    void (async () => {
      const cleanup = await listenForPush({
        onToken: (token) => void saveDeviceToken(token).catch(() => undefined),
        onOpen: (path) => void navigateRef.current(path),
      });
      if (cancelled) {
        cleanup();
        return;
      }
      stop = cleanup;
      await refreshPush();
    })().catch(() => undefined);
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [personId]);

  return null;
}
