import type { MouseEvent } from 'react';
import { useNavigate } from 'react-router';
import { ListItem, type ListItemProps } from '@ias/ui';

/** ListItem that navigates with the router (keeps a real href for new-tab clicks). */
export function LinkListItem({ to, ...props }: Omit<ListItemProps, 'href' | 'onClick'> & { to: string }) {
  const navigate = useNavigate();
  const onClick = (event: MouseEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(to);
  };
  return <ListItem {...props} href={to} onClick={onClick} />;
}
