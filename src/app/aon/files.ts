import { extensionOf } from '@/domain/names';
import { aiSource } from '../ai';
import { READABLE, textReader } from '../file-texts';
import { toast } from '../toast-store';
import { useAon } from './chats';
import { inTag } from './protocol';

/** A file from the user's device that goes along with a question. It is not added to My Doc. */
export interface Attachment {
  name: string;
  /** What the file says; '' for a picture. */
  text: string;
  /** A picture, as a JPEG data URL. */
  image?: string;
}

const MAX_BYTES = 30 * 1024 * 1024;
/** Longest side of a picture, in pixels: more costs tokens without showing the model more. */
const MAX_SIDE = 1568;
const MAX_IMAGES = 4;

const MAX_TEXT = 100_000;

/** Characters of attached text a question may carry. The shared allowance takes 60,000 in all. */
export const fileBudget = () => (aiSource() === 'own-key' ? MAX_TEXT : 16_000);

/** What the model gets of the files in a conversation: the newest ones first in line for room. */
export function filesForModel(files: Attachment[], budget: number) {
  const parts: string[] = [];
  let left = budget;
  for (const f of [...files].reverse()) {
    // A picture from before a reload has only its name left.
    if (f.image || !f.text) continue;
    const text = f.text.slice(0, left);
    left -= text.length;
    const cut = text.length < f.text.length ? '\n(cut: the file is longer)' : '';
    parts.unshift(inTag('file', { name: f.name }, text + cut));
  }
  return {
    text: parts.map((p) => `${p}\n\n`).join(''),
    images: files.flatMap((f) => f.image ?? []).slice(-MAX_IMAGES),
  };
}

async function picture(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('This picture can’t be opened in this browser.');
  });
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const g = canvas.getContext('2d')!;
  // JPEG has no transparency; without this it turns black.
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.9);
}

export async function readAttachment(file: File): Promise<Attachment> {
  const { name } = file;
  if (file.size > MAX_BYTES) throw new Error('Files can be up to 30 MB.');
  const ext = extensionOf(name);
  if (file.type.startsWith('image/') && ext !== 'svg') {
    if (aiSource() === 'default-key')
      throw new Error('Pictures need your own API key. Add one in Settings.');
    return { name, text: '', image: await picture(file) };
  }
  const data = new Uint8Array(await file.arrayBuffer());
  let text: string;
  if (READABLE.has(ext)) {
    const read = await textReader(name);
    text = await read(data).then(
      (t) => t.text,
      () => {
        throw new Error('The file is damaged or locked.');
      },
    );
  } else {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(data);
    } catch {
      text = '\0';
    }
    if (text.includes('\0')) throw new Error('AON can’t read this type of file.');
  }
  if (!text.trim()) throw new Error('There is no text in this file. A scan has only pictures.');
  // One more than is ever sent, so that a cut file is known to be cut.
  return { name, text: text.trim().slice(0, MAX_TEXT + 1) };
}

/** Reads files and puts them with the next question. */
export async function attachFiles(files: Iterable<File>) {
  useAon.setState((s) => ({ reading: s.reading + 1 }));
  try {
    for (const file of files) {
      try {
        const added = await readAttachment(file);
        useAon.setState((s) => ({ files: [...s.files, added] }));
      } catch (e) {
        toast({
          tone: 'error',
          message: `${file.name} was not attached.`,
          detail: e instanceof Error ? e.message : undefined,
        });
      }
    }
  } finally {
    useAon.setState((s) => ({ reading: s.reading - 1 }));
  }
}
