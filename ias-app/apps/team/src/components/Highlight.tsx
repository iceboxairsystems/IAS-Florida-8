import { cn } from '@ias/ui';

/** One folded (lower-case, accent-free) character per code point, so indexes map back to the original. */
export function foldChars(value: string): string[] {
  return Array.from(value, (ch) => (ch.normalize('NFD')[0] ?? ch).toLowerCase());
}

/**
 * Where `query` occurs in `text`, ignoring case and accents ("maria" matches "María").
 * Returns [start, end) in code points, or null.
 */
export function matchRange(text: string, query: string): [number, number] | null {
  const needle = foldChars(query.trim()).join('');
  if (!needle) return null;
  const hay = foldChars(text).join('');
  const start = hay.indexOf(needle);
  return start === -1 ? null : [start, start + needle.length];
}

/** Text with the matched part of a search query marked. */
export function Highlight({ text, query, className }: { text: string; query: string | null | undefined; className?: string }) {
  const range = query ? matchRange(text, query) : null;
  if (!range) return <>{text}</>;
  const chars = Array.from(text);
  return (
    <>
      {chars.slice(0, range[0]).join('')}
      <mark className={cn('rounded-[3px] bg-highlight/30 px-0.5 text-inherit', className)}>{chars.slice(range[0], range[1]).join('')}</mark>
      {chars.slice(range[1]).join('')}
    </>
  );
}
