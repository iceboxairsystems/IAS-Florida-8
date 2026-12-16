import { useEffect } from 'react';

export const APP_TITLE = 'IAS Florida';

/** Sets the browser tab title: "Visits · IAS Florida" (just "IAS Florida" when there is no screen title). */
export function usePageTitle(title?: string | null): void {
  useEffect(() => {
    document.title = title ? `${title} · ${APP_TITLE}` : APP_TITLE;
  }, [title]);
}
