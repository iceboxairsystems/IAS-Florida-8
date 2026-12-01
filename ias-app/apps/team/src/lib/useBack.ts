import type { MouseEvent } from 'react';
import { useNavigate } from 'react-router';

/** PageHeader `back` prop that navigates with the router (keeps the href for new-tab clicks). */
export function useBack(href: string, label: string) {
  const navigate = useNavigate();
  return {
    href,
    label,
    onClick: (event: MouseEvent<HTMLElement>) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      navigate(href);
    },
  };
}
