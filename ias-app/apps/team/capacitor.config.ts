import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.iasflorida.team',
  appName: 'IAS Team',
  webDir: 'dist',
  // Native builds call the production API directly (VITE_API_URL at build time).
  server: { androidScheme: 'https' },
  plugins: {
    PushNotifications: { presentationOptions: ['badge', 'sound', 'alert'] },
  },
};

export default config;
