import { describe, expect, it } from 'vitest';
import type { StaffWho } from '@ias/shared';
import { formatRecoveryCode, formatSecret, hasPermission, homePathFor, otpauthLabel, recoveryCodesFile, safeRedirect, snapshotFrom } from './logic';

const staff = (role: StaffWho['role'], mfa: Partial<StaffWho['mfa']> = {}): StaffWho => ({
  kind: 'staff',
  id: 's1',
  name: 'Ana Morales',
  email: 'ana@example.com',
  role,
  language: 'es',
  permissions: [],
  mfa: { required: role !== 'technician', enabled: true, pending: false, recoveryCodesLeft: 10, ...mfa },
});

describe('auth state from the API', () => {
  it('maps the next step to a phase', () => {
    expect(snapshotFrom({ who: staff('owner'), next: 'done' }).phase).toBe('signed_in');
    expect(snapshotFrom({ who: staff('dispatcher'), next: 'mfa_setup' }).phase).toBe('mfa_setup');
    expect(snapshotFrom({ who: staff('owner'), next: 'mfa_verify' }).phase).toBe('mfa_verify');
  });

  it('never treats a customer (portal) session as signed in', () => {
    const portal = { kind: 'portal' as const, id: 'p1', name: 'Cliente', status: 'active' as const, customerId: 'c1', language: 'es' as const, phone: null, email: null };
    expect(snapshotFrom({ who: portal, next: 'done' })).toEqual({ phase: 'signed_out', who: null });
  });
});

describe('where people land', () => {
  it('sends office roles to Today and technicians to the field area', () => {
    expect(homePathFor('owner')).toBe('/today');
    expect(homePathFor('dispatcher')).toBe('/today');
    expect(homePathFor('technician')).toBe('/field');
  });

  it('only follows same-app redirects', () => {
    expect(safeRedirect('/customers/123?tab=history', 'owner')).toBe('/customers/123?tab=history');
    expect(safeRedirect('//evil.example.com', 'owner')).toBe('/today');
    expect(safeRedirect('https://evil.example.com', 'owner')).toBe('/today');
    expect(safeRedirect('/\\evil.example.com', 'owner')).toBe('/today');
    expect(safeRedirect('/sign-in?from=/x', 'owner')).toBe('/today');
    expect(safeRedirect('/two-step', 'technician')).toBe('/field');
    expect(safeRedirect('/', 'technician')).toBe('/field');
    expect(safeRedirect(null, 'dispatcher')).toBe('/today');
    expect(safeRedirect('/jobs\n/x', 'owner')).toBe('/today');
  });
});

describe('permissions', () => {
  it('hides owner-only areas from the dispatcher', () => {
    expect(hasPermission(staff('owner'), 'costs.view')).toBe(true);
    expect(hasPermission(staff('dispatcher'), 'costs.view')).toBe(false);
    expect(hasPermission(staff('dispatcher'), 'jobs.schedule')).toBe(true);
    expect(hasPermission(staff('technician'), 'jobs.read_all')).toBe(false);
    expect(hasPermission(null, 'jobs.work')).toBe(false);
  });
});

describe('two-step helpers', () => {
  it('formats secrets and recovery codes for reading', () => {
    expect(formatSecret('LM4IK4LSQEOQZOJ2')).toBe('LM4I K4LS QEOQ ZOJ2');
    expect(formatRecoveryCode('k7m2px9qrt')).toBe('k7m2p-x9qrt');
    expect(formatRecoveryCode('short')).toBe('short');
  });

  it('reads the account label from an otpauth URI', () => {
    expect(otpauthLabel('otpauth://totp/IAS%20Florida:ana%40example.com?secret=X')).toBe('IAS Florida:ana@example.com');
    expect(otpauthLabel('https://example.com')).toBeNull();
  });

  it('builds the recovery codes file', () => {
    const file = recoveryCodesFile(['aaaaa-bbbbb', 'ccccc-ddddd'], 'ana@example.com', new Date('2026-12-01T12:00:00Z'));
    expect(file).toContain('Account: ana@example.com');
    expect(file).toContain(' 1. aaaaa-bbbbb');
    expect(file).toContain(' 2. ccccc-ddddd');
  });
});
