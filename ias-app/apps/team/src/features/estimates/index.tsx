/**
 * Estimates area of IAS Team (used by the office AND by technicians on site).
 * Owner: technician-app agent. The shell imports exactly these exports:
 *
 * - `estimateRoutes`: route objects (absolute paths, e.g. "/estimates",
 *   "/estimates/:id") mounted under the authenticated layout.
 * - `estimateNav`: navigation entry for the office sidebar.
 * - `estimateDictionaries`: { en, es } strings, keys prefixed "estimates.".
 */
import type { RouteObject } from 'react-router';
import type { NavItem } from '@ias/ui';

export const estimateRoutes: RouteObject[] = [];
export const estimateNav: NavItem[] = [];
export const estimateDictionaries: { en: Record<string, string>; es: Record<string, string> } = { en: {}, es: {} };
