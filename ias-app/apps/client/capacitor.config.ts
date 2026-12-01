import type { CapacitorConfig } from '@capacitor/cli';

/**
 * IAS Florida: the built web app (dist/) inside an iPhone/Android shell. See docs/MOBILE.md.
 *
 * - API: native builds call it directly. Build with VITE_API_URL (e.g.
 *   https://api.iasflorida.com); the CSP in index.html allows that origin.
 * - The web view's own origin is capacitor://localhost (iPhone) and
 *   https://localhost (Android): both must be in the API's CORS_ORIGINS.
 * - Safe areas: the web app pads with env(safe-area-inset-*) (viewport-fit=cover);
 *   on Android 15+ Capacitor keeps the web view clear of the system bars.
 * - Links to other sites (PDF links, tel:, maps) open outside the app.
 */
const config: CapacitorConfig = {
  appId: 'com.iasflorida.client',
  appName: 'IAS Florida',
  webDir: 'dist',
  backgroundColor: '#050b14',
  server: {
    androidScheme: 'https',
  },
  ios: {
    contentInset: 'never',
    backgroundColor: '#050b14',
  },
  android: {
    backgroundColor: '#050b14',
    adjustMarginsForEdgeToEdge: 'auto',
    allowMixedContent: false,
  },
  plugins: {
    PushNotifications: { presentationOptions: ['badge', 'sound', 'alert'] },
  },
};

export default config;
