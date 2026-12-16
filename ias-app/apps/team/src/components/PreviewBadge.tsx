import { useI18n } from '@ias/ui';

/** Text of the preview badge in the app's language. */
export function previewBadgeText(language: string): string {
  return language === 'es'
    ? 'Versión de prueba · datos de ejemplo · sin mensajes ni cobros reales'
    : 'Test version · demo data · no real messages or charges';
}

/** True on the hosted preview builds (VITE_PREVIEW=true at build time), never on real builds. */
export function isPreviewBuild(): boolean {
  return import.meta.env.VITE_PREVIEW === 'true';
}

/**
 * A small pill at the top of every screen of the hosted preview, so nobody mistakes
 * the demo for the real system. Renders nothing on real builds.
 */
export function PreviewBadge() {
  const { language } = useI18n();
  if (!isPreviewBuild()) return null;
  return (
    <div role="status" className="pointer-events-none fixed inset-x-0 top-0 z-[1000] flex justify-center p-1">
      <span
        className="rounded-pill border px-3 py-0.5 text-[11px] font-semibold uppercase tracking-[0.08em] backdrop-blur"
        style={{ background: 'rgba(245, 158, 11, 0.16)', color: '#fbbf24', borderColor: 'rgba(251, 191, 36, 0.45)' }}
      >
        {previewBadgeText(language)}
      </span>
    </div>
  );
}
