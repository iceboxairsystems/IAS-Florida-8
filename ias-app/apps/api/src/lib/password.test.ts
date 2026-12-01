import { hash } from '@node-rs/argon2';
import { passwordProblems } from '@ias/shared';
import { describe, expect, it } from 'vitest';
import { assertPasswordPolicy, hashPassword, needsRehash, verifyPassword } from './password';
import { AppError } from './errors';

describe('argon2id hashing', () => {
  it('hashes with argon2id and verifies', async () => {
    const stored = await hashPassword('blue canyon rocket 42');
    expect(stored.startsWith('$argon2id$v=19$m=19456,t=2,p=1$')).toBe(true);
    expect(await verifyPassword(stored, 'blue canyon rocket 42')).toBe(true);
    expect(await verifyPassword(stored, 'blue canyon rocket 43')).toBe(false);
  });

  it('treats composed and decomposed accents as the same password (NFKC)', async () => {
    const composed = 'contrase\u00f1a de mam\u00e1 2026';
    const decomposed = 'contrasen\u0303a de mama\u0301 2026';
    expect(composed).not.toBe(decomposed);
    expect(await verifyPassword(await hashPassword(composed), decomposed)).toBe(true);
  });

  it('salts every hash', async () => {
    expect(await hashPassword('same password here')).not.toBe(
      await hashPassword('same password here'),
    );
  });

  it('returns false (after a real check) when there is no stored hash', async () => {
    expect(await verifyPassword(null, 'anything at all')).toBe(false);
    expect(await verifyPassword(undefined, '')).toBe(false);
  });

  it('treats a malformed stored hash as a failed check', async () => {
    expect(await verifyPassword('not-a-hash', 'x')).toBe(false);
  });

  it('flags weaker hashes for upgrade', async () => {
    const weak = await hash('legacy password', { memoryCost: 4096, timeCost: 1, parallelism: 1 });
    expect(needsRehash(weak)).toBe(true);
    expect(needsRehash(await hashPassword('current policy'))).toBe(false);
    expect(needsRehash('garbage')).toBe(true);
  });
});

describe('password policy', () => {
  const ctx = { email: 'maria.gonzalez@iasflorida.com', name: 'María González' };

  it('accepts a long passphrase', () => {
    expect(passwordProblems('purple elephant dances slowly', ctx)).toEqual([]);
    expect(() => assertPasswordPolicy('purple elephant dances slowly', ctx)).not.toThrow();
  });

  it('enforces 12 to 128 characters', () => {
    expect(passwordProblems('short pass1', ctx)).toContain('too_short');
    expect(passwordProblems('x'.repeat(60) + 'yz'.repeat(40), ctx)).toContain('too_long');
  });

  it.each([
    'Password2024!',
    'password12345',
    'Miami12345678',
    'qwertyuiop12',
    '123456789012',
    'aaaaaaaaaaaaaaa',
    'abababababababab',
    'IASFlorida2026!',
    'Contraseña1234',
    'q1w2e3r4t5y6',
  ])('rejects the common password %s', (password) => {
    expect(passwordProblems(password, {})).toContain('too_common');
  });

  it.each(['gonzalez rocks 2026!', 'MariaRocks2026!!', 'maria.gonzalez99', 'my IASFLORIDA job'])(
    'rejects %s because it contains the name or email',
    (password) => {
      expect(passwordProblems(password, ctx)).toContain('personal_info');
    },
  );

  it('ignores free email domains and very short name parts', () => {
    expect(
      passwordProblems('gmail is where I live now', { email: 'al@gmail.com', name: 'Al Li' }),
    ).toEqual([]);
  });

  it('throws a 400 with field messages', () => {
    try {
      assertPasswordPolicy('Password2024!', ctx, 'newPassword');
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      const appError = error as AppError;
      expect(appError.statusCode).toBe(400);
      expect(appError.fields?.newPassword?.length).toBeGreaterThan(0);
    }
  });
});
