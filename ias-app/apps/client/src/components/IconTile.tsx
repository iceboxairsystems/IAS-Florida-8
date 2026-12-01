import type { ReactNode } from 'react';
import { cn, tileClass, type TileTone } from '@ias/ui';

/** Gradient icon square (website style). */
export function IconTile({ tone = 'ice', size = 'md', children, className }: { tone?: TileTone; size?: 'sm' | 'md' | 'lg'; children: ReactNode; className?: string }) {
  const sizes = { sm: 'size-9 rounded-[11px] [&_svg]:size-[18px]', md: 'size-11 rounded-[13px] [&_svg]:size-5', lg: 'size-14 rounded-2xl [&_svg]:size-7' };
  return <span className={cn('grid shrink-0 place-items-center', sizes[size], tileClass[tone], className)}>{children}</span>;
}
