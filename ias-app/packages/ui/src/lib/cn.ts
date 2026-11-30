import { clsx, type ClassValue } from 'clsx';

/** Joins class names (clsx). */
export function cn(...inputs: ClassValue[]): string {
  return clsx(inputs);
}

export type { ClassValue };
