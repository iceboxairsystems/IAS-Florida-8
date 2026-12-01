import type { MouseEventHandler } from 'react';
import { ArrowLeft } from 'lucide-react';

/** Same look as PageHeader's back button, for pages with a custom header. */
export function BackLink({ href, label, onClick }: { href: string; label: string; onClick: MouseEventHandler<HTMLElement> }) {
  return (
    <a
      href={href}
      onClick={onClick}
      className="group/back -ml-2 mb-3 inline-flex h-11 items-center gap-1.5 rounded-pill pr-3 pl-2 text-sm font-semibold text-muted transition-colors hover:text-fg"
    >
      <ArrowLeft aria-hidden className="size-4.5 transition-transform group-hover/back:-translate-x-0.5" />
      {label}
    </a>
  );
}
