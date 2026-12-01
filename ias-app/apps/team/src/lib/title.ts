import { useEffect } from 'react';

/** Sets the browser tab title: "Schedule · IAS Team". */
export function usePageTitle(title?: string | null): void {
  useEffect(() => {
    document.title = title ? `${title} · IAS Team` : 'IAS Team';
  }, [title]);
}
