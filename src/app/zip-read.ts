import { inflateSync } from 'fflate';

export interface ZipItem {
  path: string;
  /** Null for an empty folder. */
  file: Blob | null;
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function crc32(bytes: Uint8Array): number {
  let c = ~0;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]!) & 255]! ^ (c >>> 8);
  return ~c >>> 0;
}

const BROKEN = 'This zip file is damaged or incomplete.';

/**
 * Reads every file of a zip, one at a time from the blob, so an archive much larger than
 * memory can hold at once still opens. Throws if any part is damaged: restoring half a
 * backup must not look like success.
 */
export async function readZip(zip: Blob): Promise<ZipItem[]> {
  const view = async (from: number, to: number) =>
    new DataView(await zip.slice(from, to).arrayBuffer());

  // The directory of files sits at the end, found through its closing record.
  const tailAt = Math.max(0, zip.size - 65_557);
  const tail = await view(tailAt, zip.size);
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error(BROKEN);
  const count = tail.getUint16(end + 10, true);
  const at = tail.getUint32(end + 16, true);
  if (count === 0xffff || at === 0xffffffff)
    throw new Error('This zip file is larger than My Doc can restore.');
  const dir = await view(at, at + tail.getUint32(end + 12, true));

  const out: ZipItem[] = [];
  const names = new TextDecoder();
  let p = 0;
  try {
    for (let i = 0; i < count; i++) {
      if (dir.getUint32(p, true) !== 0x02014b50) throw new Error(BROKEN);
      const method = dir.getUint16(p + 10, true);
      const crc = dir.getUint32(p + 16, true);
      const packed = dir.getUint32(p + 20, true);
      const size = dir.getUint32(p + 24, true);
      const nameLength = dir.getUint16(p + 28, true);
      const offset = dir.getUint32(p + 42, true);
      const path = names.decode(new Uint8Array(dir.buffer, p + 46, nameLength));
      p += 46 + nameLength + dir.getUint16(p + 30, true) + dir.getUint16(p + 32, true);
      if (path.endsWith('/')) {
        out.push({ path, file: null });
        continue;
      }
      const head = await view(offset, offset + 30);
      if (head.getUint32(0, true) !== 0x04034b50 || (method !== 0 && method !== 8))
        throw new Error(BROKEN);
      const start = offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
      let bytes = new Uint8Array(await zip.slice(start, start + packed).arrayBuffer());
      if (method === 8) bytes = inflateSync(bytes, { out: new Uint8Array(size) });
      if (bytes.length !== size || crc32(bytes) !== crc) throw new Error(BROKEN);
      out.push({ path, file: new Blob([bytes]) });
    }
  } catch (err) {
    throw new Error(BROKEN, { cause: err });
  }
  return out;
}
