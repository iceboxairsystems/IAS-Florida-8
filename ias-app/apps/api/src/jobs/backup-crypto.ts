/**
 * Streaming encryption for backup files (AES-256-GCM, key = BACKUP_ENCRYPTION_KEY).
 *
 * File format ("IASBKP01"), all sizes in bytes:
 *
 *   offset 0      8   magic "IASBKP01" (ASCII): format version 1
 *   offset 8     12   IV / nonce, random for every file
 *   offset 20     n   ciphertext of the pg_dump custom-format output
 *   offset 20+n  16   GCM authentication tag
 *
 * The 20-byte header is authenticated as additional data (AAD), so changing
 * any byte of the file makes decryption fail. One key encrypts at most a few
 * thousand files with random 96-bit IVs, far inside GCM's limits; a single
 * file must stay below 64 GiB (GCM's per-message limit).
 *
 * Decryption streams too, but its output is only trustworthy once the stream
 * ends without error (the tag is checked at the end): restore decrypts to a
 * file first and runs pg_restore only after that succeeds.
 */
import { createCipheriv, createDecipheriv, randomBytes, type DecipherGCM } from 'node:crypto';
import { Transform, type TransformCallback } from 'node:stream';

export const BACKUP_MAGIC = Buffer.from('IASBKP01', 'ascii');
const IV_BYTES = 12;
const TAG_BYTES = 16;
export const BACKUP_HEADER_BYTES = BACKUP_MAGIC.length + IV_BYTES;

function decodeKey(keyBase64: string): Buffer {
  const key = Buffer.from(keyBase64, 'base64');
  if (key.length !== 32) throw new Error('BACKUP_ENCRYPTION_KEY must be 32 bytes encoded as base64 (openssl rand -base64 32)');
  return key;
}

export function createEncryptStream(keyBase64: string): Transform {
  const key = decodeKey(keyBase64);
  const iv = randomBytes(IV_BYTES);
  const header = Buffer.concat([BACKUP_MAGIC, iv]);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(header);
  let headerSent = false;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback: TransformCallback) {
      if (!headerSent) {
        this.push(header);
        headerSent = true;
      }
      callback(null, cipher.update(chunk));
    },
    flush(callback: TransformCallback) {
      if (!headerSent) this.push(header);
      this.push(cipher.final());
      this.push(cipher.getAuthTag());
      callback();
    },
  });
}

export function createDecryptStream(keyBase64: string): Transform {
  const key = decodeKey(keyBase64);
  let decipher: DecipherGCM | null = null;
  let pending: Buffer = Buffer.alloc(0);
  return new Transform({
    transform(chunk: Buffer, _encoding, callback: TransformCallback) {
      try {
        pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
        if (!decipher) {
          if (pending.length < BACKUP_HEADER_BYTES) return callback();
          const header = pending.subarray(0, BACKUP_HEADER_BYTES);
          if (!header.subarray(0, BACKUP_MAGIC.length).equals(BACKUP_MAGIC)) {
            throw new Error('This is not an IAS Florida backup file (unknown header)');
          }
          decipher = createDecipheriv('aes-256-gcm', key, header.subarray(BACKUP_MAGIC.length));
          decipher.setAAD(Buffer.from(header));
          pending = pending.subarray(BACKUP_HEADER_BYTES);
        }
        // Hold back the last 16 bytes: they may be the authentication tag.
        if (pending.length <= TAG_BYTES) return callback();
        const body = pending.subarray(0, pending.length - TAG_BYTES);
        pending = Buffer.from(pending.subarray(pending.length - TAG_BYTES));
        callback(null, decipher.update(body));
      } catch (err) {
        callback(err as Error);
      }
    },
    flush(callback: TransformCallback) {
      if (!decipher || pending.length !== TAG_BYTES) {
        callback(new Error('The backup file is incomplete (truncated)'));
        return;
      }
      try {
        decipher.setAuthTag(pending);
        callback(null, decipher.final());
      } catch {
        callback(new Error('The backup file failed its integrity check: wrong BACKUP_ENCRYPTION_KEY or a corrupted file'));
      }
    },
  });
}
