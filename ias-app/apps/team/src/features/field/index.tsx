/**
 * Technician (field) area of IAS Team.
 * Owner: technician-app agent. The shell (owned by the office-app agent)
 * imports exactly these exports:
 *
 * - `fieldRoutes`: React Router route objects mounted under the authenticated
 *   layout (paths are absolute, e.g. "/field", "/field/jobs/:id").
 * - `fieldNav`: navigation entries shown to technicians.
 * - `fieldDictionaries`: { en, es } strings, keys prefixed "field.".
 */
import type { RouteObject } from 'react-router';
import type { NavItem } from '@ias/ui';

export const fieldRoutes: RouteObject[] = [];
export const fieldNav: NavItem[] = [];
export const fieldDictionaries: { en: Record<string, string>; es: Record<string, string> } = { en: {}, es: {} };
