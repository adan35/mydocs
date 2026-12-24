/**
 * Password protection for backups: AES-256-GCM with a key made from the password by
 * PBKDF2-SHA-256.
 *
 * File: magic, iterations (u32), salt (16 bytes), nonce (7 bytes), then the zip in sealed
 * chunks. Every chunk's IV holds its number and whether it is the last one, so a file that
 * was cut short, reordered or changed never opens. The header is authenticated too.
 *
 * Only the derived key is kept on this device, in a form scripts can use but not read out.
 */

type Bytes = Uint8Array<ArrayBuffer>;

export interface BackupKey {
  key: CryptoKey;
  salt: Bytes;
  iterations: number;
}

const MAGIC = new TextEncoder().encode('MYDOCBAK1');
const CHUNK = 1 << 20;
const TAG = 16;
const SALT = 16;
const NONCE = 7;
const HEADER = MAGIC.length + 4 + SALT + NONCE;
const ITERATIONS = 600_000;
/** More than any real backup says; a made-up file must not freeze the page. */
const MAX_ITERATIONS = 10_000_000;

export const ENCRYPTED_EXTENSION = '.zip.enc';

export async function makeKey(
  password: string,
  salt: Bytes = crypto.getRandomValues(new Uint8Array(SALT)),
  iterations = ITERATIONS,
): Promise<BackupKey> {
  // The same password typed on another keyboard can be other bytes for the same letters.
  const secret = new TextEncoder().encode(password.normalize('NFC'));
  const base = await crypto.subtle.importKey('raw', secret, 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  return { key, salt, iterations };
}

function params(header: Bytes, index: number, last: boolean): AesGcmParams {
  const iv = new Uint8Array(12);
  iv.set(header.subarray(HEADER - NONCE));
  new DataView(iv.buffer).setUint32(NONCE, index);
  iv[11] = last ? 1 : 0;
  return { name: 'AES-GCM', iv, additionalData: header };
}

/** Seals what is written to it, in order, into `sink`. `close` must be called at the end. */
export function encryptor(k: BackupKey, sink: (chunk: Bytes) => Promise<void> | void) {
  const header = new Uint8Array(HEADER);
  header.set(MAGIC);
  new DataView(header.buffer).setUint32(MAGIC.length, k.iterations);
  header.set(k.salt, MAGIC.length + 4);
  header.set(crypto.getRandomValues(new Uint8Array(NONCE)), HEADER - NONCE);
  let buffer = new Uint8Array(CHUNK);
  let used = 0;
  let index = 0;
  let size = 0;
  const put = async (chunk: Bytes) => {
    size += chunk.length;
    await sink(chunk);
  };
  const seal = async (last: boolean) => {
    if (!index) await put(header);
    const plain = buffer.subarray(0, used);
    const sealed = await crypto.subtle.encrypt(params(header, index++, last), k.key, plain);
    buffer = new Uint8Array(last ? 0 : CHUNK);
    used = 0;
    await put(new Uint8Array(sealed));
  };
  return {
    async write(data: Bytes): Promise<void> {
      for (let at = 0; at < data.length;) {
        // A full chunk waits for more data, because only then it isn't the last.
        if (used === CHUNK) await seal(false);
        const part = data.subarray(at, at + CHUNK - used);
        buffer.set(part, used);
        used += part.length;
        at += part.length;
      }
    },
    /** Resolves to the size of the whole file. */
    async close(): Promise<number> {
      await seal(true);
      return size;
    },
  };
}

export async function isEncrypted(file: Blob): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, MAGIC.length).arrayBuffer());
  return head.length === MAGIC.length && MAGIC.every((b, i) => head[i] === b);
}

/** The key opens this file only if it was made with the same password and salt. */
export async function keyFor(file: Blob, password: string): Promise<BackupKey> {
  const header = new Uint8Array(await file.slice(0, HEADER).arrayBuffer());
  const damaged = new Error('This backup is damaged or incomplete.');
  if (header.length < HEADER) throw damaged;
  const iterations = new DataView(header.buffer).getUint32(MAGIC.length);
  if (!iterations || iterations > MAX_ITERATIONS) throw damaged;
  return makeKey(password, header.slice(MAGIC.length + 4, HEADER - NONCE), iterations);
}

/**
 * Opens an encrypted backup. Null when the first chunk doesn't open, which is what a wrong
 * password looks like; throws when a later part is damaged or missing.
 */
export async function decrypt(file: Blob, k: BackupKey): Promise<Blob | null> {
  const header = new Uint8Array(await file.slice(0, HEADER).arrayBuffer());
  const parts: Blob[] = [];
  for (let at = HEADER, index = 0; at < file.size || !index; index++) {
    const end = Math.min(at + CHUNK + TAG, file.size);
    const sealed = await file.slice(at, end).arrayBuffer();
    try {
      const plain = await crypto.subtle.decrypt(
        params(header, index, end === file.size),
        k.key,
        sealed,
      );
      parts.push(new Blob([plain]));
    } catch {
      if (!index) return null;
      throw new Error('This backup is damaged or incomplete.');
    }
    at = end;
  }
  return new Blob(parts);
}
