import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './playground.css';
import { UiProvider } from '../src';
import { App } from './App';
import { dictionaries } from './i18n';

/* URL overrides for screenshots: ?theme=sol&lang=es&sidebar=collapsed */
const params = new URLSearchParams(window.location.search);
try {
  const theme = params.get('theme');
  const lang = params.get('lang');
  const sidebar = params.get('sidebar');
  if (theme) window.localStorage.setItem('ias.theme', theme);
  if (lang) window.localStorage.setItem('ias.language', lang);
  if (sidebar) window.localStorage.setItem('ias.sidebar', sidebar);
} catch {
  /* ignore */
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <UiProvider dictionaries={dictionaries} defaultLanguage="en">
      <App />
    </UiProvider>
  </StrictMode>,
);
