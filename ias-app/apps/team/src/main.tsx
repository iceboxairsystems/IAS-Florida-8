import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router';
import { UiProvider } from '@ias/ui';
import { PreviewBadge } from './components/PreviewBadge';
import './index.css';
import { initNativeShell } from './lib/native-shell';
import { fieldDictionaries } from './features/field';
import { estimateDictionaries } from './features/estimates';
import { paymentsDictionaries } from './features/payments';
import { mergeDictionaries, officeDictionaries } from './i18n';
import { queryClient } from './lib/query';
import { createAppRouter } from './App';

/** Office strings + the field, estimates and payments areas (their keys are prefixed, so nothing collides). */
const dictionaries = mergeDictionaries(officeDictionaries, fieldDictionaries, estimateDictionaries, paymentsDictionaries);

const router = createAppRouter();

initNativeShell();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <UiProvider dictionaries={dictionaries} defaultTheme="dark" defaultLanguage="en">
        <PreviewBadge />
        <RouterProvider router={router} />
      </UiProvider>
    </QueryClientProvider>
  </StrictMode>,
);
