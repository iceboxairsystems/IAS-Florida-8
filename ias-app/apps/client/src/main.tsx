import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router';
import { UiProvider } from '@ias/ui';
import { PreviewBadge } from './components/PreviewBadge';
import './index.css';
import { initNativeShell } from './lib/native-shell';
import { dictionaries } from './i18n';
import { onLanguageChange } from './lib/language';
import { queryClient } from './lib/query';
import { router } from './router';

initNativeShell();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <UiProvider dictionaries={dictionaries} defaultTheme="dark" onLanguageChange={onLanguageChange}>
        <PreviewBadge />
        <RouterProvider router={router} />
      </UiProvider>
    </QueryClientProvider>
  </StrictMode>,
);
