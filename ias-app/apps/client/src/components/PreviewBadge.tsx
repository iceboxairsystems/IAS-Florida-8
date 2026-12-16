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
 * A slim strip above every screen of the hosted preview, so nobody mistakes the demo for the
 * real system. It sits in the page flow (it scrolls away with the page) instead of floating over
 * the header, so it never covers the logo, the EN/ES toggle or any button. Theme colors, so it
 * stays readable in light and dark. Renders nothing on real builds.
 */
export function PreviewBadge() {
  const { language } = useI18n();
  if (!isPreviewBuild()) return null;
  return (
    <div
      role="note"
      className="w-full border-b border-warning/30 bg-warning/10 px-4 py-1 text-center text-[11px] leading-4 font-semibold tracking-[0.06em] text-warning uppercase"
    >
      {previewBadgeText(language)}
    </div>
  );
}
