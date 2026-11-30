/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** API origin for native builds, e.g. https://api.iasflorida.com. Empty in web builds served next to the API. */
  readonly VITE_API_URL?: string;
  readonly VITE_STRIPE_PUBLISHABLE_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
