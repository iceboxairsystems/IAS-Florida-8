import { useSyncExternalStore } from 'react';
import { WifiOff } from 'lucide-react';
import { useAppT } from '../i18n';

const subscribe = (callback: () => void) => {
  window.addEventListener('online', callback);
  window.addEventListener('offline', callback);
  return () => {
    window.removeEventListener('online', callback);
    window.removeEventListener('offline', callback);
  };
};

/** Whether the device reports a connection (true during server rendering). */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
}

/** Thin warning while the device has no connection; mirrors the team app's banner. */
export function OfflineBanner() {
  const t = useAppT();
  const online = useOnline();
  if (online) return null;
  return (
    <div role="status" className="mb-4 flex items-center gap-2.5 rounded-md border border-warning/30 bg-warning/10 px-3.5 py-2.5 text-sm font-medium text-warning">
      <WifiOff aria-hidden className="size-4 shrink-0" />
      {t('common.offline')}
    </div>
  );
}
