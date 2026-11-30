/**
 * Module: auth
 * Owner: security agent: sign-in for staff (password + 2FA) and customers (one-time code), sessions, sign-up.
 */
import type { ApiModule } from '../types';

export const authModule: ApiModule = {
  name: 'auth',
};
