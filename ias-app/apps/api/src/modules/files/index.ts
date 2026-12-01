/**
 * Module: files
 * Owner: mobile platform: short-lived signed links for photos and PDFs, so
 * <img> tags and the system browser can open them without the session
 * (native apps authenticate with a Bearer token those can't send).
 * The `*-url` routes that issue links live next to each resource
 * (jobs, estimates, invoices); this module serves `/api/v1/files/:token`.
 */
import type { ApiModule } from '../types';
import { filesPublicRoutes } from './routes.public';

export const filesModule: ApiModule = {
  name: 'files',
  public: filesPublicRoutes,
};
