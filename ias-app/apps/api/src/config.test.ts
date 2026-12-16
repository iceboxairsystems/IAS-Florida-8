import { describe, expect, it } from 'vitest';
import { loadConfig } from './config';

const key = (fill: number) => Buffer.alloc(32, fill).toString('base64');
const previewEnv = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgres://ias:secret@db.example.com:5432/ias',
  APP_ENCRYPTION_KEY: key(1),
  APP_HMAC_KEY: key(2),
  CORS_ORIGINS: 'https://team-preview.example.com,https://app-preview.example.com',
  PUBLIC_CLIENT_APP_URL: 'https://app-preview.example.com',
  PUBLIC_TEAM_APP_URL: 'https://team-preview.example.com',
  PUBLIC_API_URL: 'https://api-preview.example.com',
  SMS_PROVIDER: 'console',
  EMAIL_PROVIDER: 'console',
  STORAGE_DRIVER: 'local',
  MFA_ENFORCED: 'false',
  DEMO_SIGN_IN_WITHOUT_CODE: 'true',
  // Required with IAS_PREVIEW=true (lib/demo-policy.ts); test values only.
  DEMO_GATE_SECRET: 'test-gate-code-2026',
  SEED_DEMO_PASSWORD: 'orchid-lantern-river-42',
};

describe('IAS_PREVIEW (hosted preview for the team)', () => {
  it('lets a production build run with demo relaxations only when IAS_PREVIEW=true', () => {
    const config = loadConfig({ ...previewEnv, IAS_PREVIEW: 'true' });
    expect(config.IAS_PREVIEW).toBe(true);
    expect(config.MFA_ENFORCED).toBe(false);
    expect(config.DEMO_SIGN_IN_WITHOUT_CODE).toBe(true);
    expect(config.COOKIE_SECURE).toBe(true);
  });

  it('refuses the same relaxations on a real production deployment', () => {
    expect(() => loadConfig(previewEnv)).toThrow(/MFA_ENFORCED|DEMO_SIGN_IN_WITHOUT_CODE|SMS_PROVIDER/);
  });

  it('keeps the HTTPS and key checks even in preview', () => {
    expect(() => loadConfig({ ...previewEnv, IAS_PREVIEW: 'true', PUBLIC_CLIENT_APP_URL: 'http://app-preview.example.com' })).toThrow(/https/);
    expect(() => loadConfig({ ...previewEnv, IAS_PREVIEW: 'true', APP_HMAC_KEY: key(1) })).toThrow(/APP_HMAC_KEY/);
    expect(() => loadConfig({ ...previewEnv, IAS_PREVIEW: 'true', COOKIE_SECURE: 'false' })).toThrow(/COOKIE_SECURE/);
  });
});
