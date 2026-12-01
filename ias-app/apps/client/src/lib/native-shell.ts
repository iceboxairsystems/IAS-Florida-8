/**
 * Native-only touches (no-ops in the browser):
 * - status bar text follows the theme (light text on dark, dark text on "sol");
 * - Android back button walks back through the app, and leaves it at the start.
 */
import { App } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';
import { getPlatform, isNative } from './platform';

function syncStatusBar(): void {
  const sol = document.documentElement.getAttribute('data-theme') === 'sol';
  // Style.Dark = light text (for dark backgrounds); Style.Light = dark text.
  void StatusBar.setStyle({ style: sol ? Style.Light : Style.Dark }).catch(() => undefined);
  if (getPlatform() === 'android') {
    void StatusBar.setBackgroundColor({ color: sol ? '#F3F6FA' : '#050B14' }).catch(() => undefined);
  }
}

export function initNativeShell(): void {
  if (!isNative()) return;
  syncStatusBar();
  new MutationObserver(syncStatusBar).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  void App.addListener('backButton', ({ canGoBack }) => {
    if (canGoBack) window.history.back();
    else void App.exitApp();
  });
}
