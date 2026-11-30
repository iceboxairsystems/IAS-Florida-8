import { createElement, isValidElement, type ComponentType, type ReactNode } from 'react';

/** Something that renders an icon: a Lucide component (`Home`) or an element (`<Home />`). */
export type IconLike = ComponentType<{ className?: string; strokeWidth?: number; 'aria-hidden'?: boolean }> | ReactNode;

function isComponent(value: unknown): value is ComponentType<Record<string, unknown>> {
  if (typeof value === 'function') return true;
  return typeof value === 'object' && value !== null && '$$typeof' in value && !isValidElement(value);
}

export function renderIcon(
  icon: IconLike | undefined,
  props: { className?: string; strokeWidth?: number } = {},
): ReactNode {
  if (icon == null || icon === false) return null;
  if (isValidElement(icon)) return icon;
  if (isComponent(icon)) return createElement(icon, { 'aria-hidden': true, ...props });
  return icon as ReactNode;
}
