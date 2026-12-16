#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';
/**
 * Derives one 32-byte key (base64, the format config.ts validates for APP_ENCRYPTION_KEY
 * and APP_HMAC_KEY) from DEMO_KEY_SEED, the random string Render generates for the private
 * demo (render.yaml: generateValue). HKDF-SHA256 with a fixed salt and a distinct `info`
 * per key, so the two keys differ and nobody has to paste keys into a dashboard.
 *
 *   APP_ENCRYPTION_KEY="$(node infra/demo-derive-key.cjs 'IAS Florida demo v1: APP_ENCRYPTION_KEY')"
 *
 * The seed is read from the environment, never from the arguments (arguments show in
 * process lists); the key goes to stdout only. Refuses an empty or short seed.
 * Used by infra/demo-entrypoint.sh; tested in apps/api/test/demo-gate.test.ts.
 */
const { hkdfSync } = require('node:crypto');

const MIN_SEED_LENGTH = 16;
const SALT = 'IAS Florida demo v1';
const KEY_BYTES = 32;

function derive(seed, info) {
  if (typeof seed !== 'string' || seed.trim() === '') throw new Error('DEMO_KEY_SEED is missing (Render generates it: generateValue in render.yaml)');
  if ([...seed].length < MIN_SEED_LENGTH) throw new Error(`DEMO_KEY_SEED is too short: use at least ${MIN_SEED_LENGTH} characters`);
  if (typeof info !== 'string' || info.trim() === '') throw new Error('usage: node infra/demo-derive-key.cjs <info string>');
  return Buffer.from(hkdfSync('sha256', seed, SALT, info, KEY_BYTES)).toString('base64');
}

if (require.main === module) {
  try {
    process.stdout.write(derive(process.env.DEMO_KEY_SEED ?? '', process.argv[2] ?? ''));
  } catch (err) {
    console.error(`[demo] ${err.message}`);
    process.exit(1);
  }
}

module.exports = { derive, MIN_SEED_LENGTH, SALT, KEY_BYTES };
