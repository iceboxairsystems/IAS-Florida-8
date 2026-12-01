import { useCallback, useEffect, useState } from 'react';
import { Switch, useI18n, useToast } from '@ias/ui';
import type { Language } from '@ias/shared';
import { isNative } from '../lib/platform';
import { PUSH_CHANGED_EVENT, enablePush, pushIsOn, pushPermission, turnPushOff } from './push';

const TEXT: Record<Language, Record<'label' | 'on' | 'off' | 'denied' | 'deniedToast' | 'failed', string>> = {
  en: {
    label: 'Notifications on this phone',
    on: 'Visit updates, estimates and bills arrive on this phone.',
    off: 'Turn on to hear when your visit is scheduled, the technician is on the way, or a bill is ready.',
    denied: 'Notifications are blocked for IAS Florida. Turn them on in your phone’s Settings.',
    deniedToast: 'Turn notifications on in your phone’s Settings',
    failed: 'We couldn’t change notifications. Please try again.',
  },
  es: {
    label: 'Notificaciones en este teléfono',
    on: 'Las novedades de tus visitas, presupuestos y facturas llegan a este teléfono.',
    off: 'Actívalas para saber cuándo se agenda tu visita, cuándo va el técnico en camino o cuándo hay una factura.',
    denied: 'Las notificaciones de IAS Florida están bloqueadas. Actívalas en la Configuración del teléfono.',
    deniedToast: 'Activa las notificaciones en la Configuración del teléfono',
    failed: 'No pudimos cambiar las notificaciones. Inténtalo de nuevo.',
  },
};

/**
 * Account screen switch for push notifications on this phone (iPhone/Android
 * only; renders nothing on the web, where messages come by text and email).
 */
export function PushToggle() {
  const { language } = useI18n();
  const text = TEXT[language];
  const toast = useToast();
  const [on, setOn] = useState(false);
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const [isOn, permission] = await Promise.all([pushIsOn(), pushPermission()]);
    setOn(isOn);
    setDenied(permission === 'denied');
  }, []);

  useEffect(() => {
    if (!isNative()) return;
    void refresh().catch(() => undefined);
    const onChange = () => void refresh().catch(() => undefined);
    window.addEventListener(PUSH_CHANGED_EVENT, onChange);
    // Back from the phone's Settings: the permission may have changed.
    document.addEventListener('visibilitychange', onChange);
    return () => {
      window.removeEventListener(PUSH_CHANGED_EVENT, onChange);
      document.removeEventListener('visibilitychange', onChange);
    };
  }, [refresh]);

  if (!isNative()) return null;

  const change = async (next: boolean) => {
    setBusy(true);
    try {
      if (next) {
        const permission = await enablePush({ ask: true });
        if (permission === 'denied') {
          setDenied(true);
          toast.info(text.deniedToast);
        }
        // "On" shows once the token reached the API (PUSH_CHANGED_EVENT).
      } else {
        await turnPushOff();
        setOn(false);
      }
    } catch {
      toast.error(text.failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2 p-4">
      <Switch
        label={<span className="font-semibold">{text.label}</span>}
        description={denied && !on ? text.denied : on ? text.on : text.off}
        checked={on}
        onCheckedChange={(next) => void change(next)}
        disabled={busy}
      />
    </div>
  );
}
