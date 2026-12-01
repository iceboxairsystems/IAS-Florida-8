import { Fragment, type ReactNode } from 'react';

/**
 * Renders a translated sentence with React nodes in its {placeholders}:
 *   <Rich text={t('register.terms')} values={{ terms: <a …/>, privacy: <a …/> }} />
 * Unknown placeholders are left as text.
 */
export function Rich({ text, values }: { text: string; values: Record<string, ReactNode> }) {
  const parts = text.split(/(\{\w+\})/g);
  return (
    <>
      {parts.map((part, index) => {
        const match = /^\{(\w+)\}$/.exec(part);
        const key = match?.[1];
        if (key && key in values) return <Fragment key={index}>{values[key]}</Fragment>;
        return <Fragment key={index}>{part}</Fragment>;
      })}
    </>
  );
}
