import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The desktop app's backup folder, in memory. */
const disk = vi.hoisted(() => ({
  files: new Map<string, Uint8Array>(),
  lose: 0,
  fail: false,
}));
vi.mock('@/platform', async (original) => ({
  ...(await original<object>()),
  platform: 'desktop',
}));
vi.mock('@/platform/desktop', () => ({
  defaultBackupFolder: async () => 'C:/Documents/My Doc backups',
  backupTarget: () => ({
    list: async () => [...disk.files].map(([name, b]) => ({ name, size: b.length })),
    open: async (name: string) => {
      const chunks: number[] = [];
      return {
        write: async (c: Uint8Array) => {
          if (disk.fail) throw new Error('No space left on device');
          for (const b of c) chunks.push(b);
        },
        close: async () =>
          void disk.files.set(name, new Uint8Array(chunks.slice(0, chunks.length - disk.lose))),
        abort: async () => {},
      };
    },
    remove: async (name: string) => void disk.files.delete(name),
  }),
}));

import { MemoryProvider } from '@/storage/memory';
import { useApp } from './app-store';
import { backup, expired, useBackup } from './backup';
import { decrypt, encryptor, keyFor, makeKey } from './backup-crypt';
import { dialogs } from './dialog-store';
import { buildZip } from './exporter';
import { importItems } from './importer';
import { WorkspaceSession } from './session';
import { Workspace } from './workspace';
import { readZip } from './zip-read';

async function openWs() {
  const provider = new MemoryProvider();
  const info = await provider.create('My Work: 2026');
  const ws = await Workspace.open(await provider.open(info.id));
  return { ws, store: provider.stores.get(info.id)! };
}

const bytes = async (b: Blob | undefined) => [...new Uint8Array(await b!.arrayBuffer())];

/** Restores a zip into an empty workspace, as "Restore a backup" does. */
async function restored(zip: Blob) {
  const { ws } = await openWs();
  const items = (await readZip(zip)).map(({ path, file }) => ({
    path,
    file: file ?? new Blob(),
    folder: !file,
  }));
  const result = await importItems(
    ws,
    null,
    items,
    async () => ({ action: 'keep-both', applyToAll: true }),
    undefined,
    true,
  );
  expect(result.skipped).toEqual([]);
  return ws;
}

describe('backup and restore', () => {
  it('brings back every file and folder byte for byte', async () => {
    const { ws } = await openWs();
    const work = await ws.createFolder(null, 'Work');
    const deep = await ws.createFolder(work.id, 'node_modules');
    await ws.createFolder(work.id, 'Empty');
    await ws.createFile(deep.id, 'Überblick 漢字.md', '# Hi\n\n[[Work/Plan]]\n'.repeat(500));
    await ws.createFile(null, 'blank.md', '');
    const inner = (await buildZip(ws, null)).blob;
    // Stored as is, and full of zip signatures: the reader must not trip over them.
    await ws.createFile(null, 'archive.zip', inner);
    await ws.createFile(null, 'pic.png', new Blob([new Uint8Array([0, 255, 80, 75, 3, 4])]));

    const { blob, missing, items } = await buildZip(ws, null);
    expect({ missing, items }).toEqual({ missing: [], items: 5 });
    const back = await restored(blob);
    const paths = (w: Workspace) => w.tree.liveEntries().map((e) => w.tree.pathOf(e.id));
    expect(paths(back).sort()).toEqual(paths(ws).sort());
    for (const e of ws.tree.liveFiles()) {
      const copy = back.tree.findByPath(ws.tree.pathOf(e.id))!;
      expect(await bytes(await back.readBlob(copy.id))).toEqual(
        await bytes(await ws.readBlob(e.id)),
      );
    }
  });

  it('leaves out and names a file whose content is lost, instead of saving it empty', async () => {
    const { ws, store } = await openWs();
    await ws.createFile(null, 'good.md', 'Good');
    const bad = await ws.createFile(null, 'bad.png', new Blob(['x']));
    store.contents.delete(bad.id);
    const { blob, missing } = await buildZip(ws, null);
    expect(missing).toEqual(['bad.png']);
    expect((await readZip(blob)).map((i) => i.path)).toEqual(['good.md']);
  });

  it('refuses a damaged zip', async () => {
    const { ws } = await openWs();
    await ws.createFile(null, 'a.md', 'Some text');
    const { blob } = await buildZip(ws, null);
    await expect(readZip(blob.slice(0, blob.size - 30))).rejects.toThrow(/damaged/);
    await expect(readZip(blob.slice(20))).rejects.toThrow(/damaged/);
    // One flipped byte inside a picture, which is stored without compression.
    await ws.createFile(null, 'pic.png', new Blob([new Uint8Array(100).fill(7)]));
    const raw = new Uint8Array(await (await buildZip(ws, null)).blob.arrayBuffer());
    raw[
      raw.indexOf(
        7,
        raw.findIndex((_, i) => raw[i] === 7 && raw[i + 50] === 7),
      ) + 20
    ] = 8;
    await expect(readZip(new Blob([raw]))).rejects.toThrow(/damaged/);
    await expect(readZip(new Blob(['not a zip']))).rejects.toThrow(/damaged/);
  });
});

describe('encrypted backups', () => {
  const seal = async (size: number, password = 'pässword') => {
    const data = new Uint8Array(size).map((_, i) => i * 7);
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    const lock = encryptor(await makeKey(password, undefined, 1000), (c) => void chunks.push(c));
    // In uneven pieces, as the zip writer does.
    for (let at = 0; at < size; at += 300_001) await lock.write(data.subarray(at, at + 300_001));
    const written = await lock.close();
    const file = new Blob(chunks);
    expect(file.size).toBe(written);
    return { data, file };
  };
  const MB = 1 << 20;

  it('opens with the password, whatever the size', async () => {
    for (const size of [0, 5, MB, 2 * MB, 2 * MB + 1]) {
      const { data, file } = await seal(size);
      const out = await decrypt(file, await keyFor(file, 'pa\u0308ssword'));
      expect(Buffer.compare(Buffer.from(await out!.arrayBuffer()), Buffer.from(data))).toBe(0);
      expect(await decrypt(file, await keyFor(file, 'wrong'))).toBeNull();
    }
  });

  it('refuses a file that was cut, changed or put together differently', async () => {
    const { file } = await seal(2 * MB + 9);
    const key = await keyFor(file, 'pässword');
    const raw = new Uint8Array(await file.arrayBuffer());
    const head = raw.length - (2 * (MB + 16) + 9 + 16);
    const part = (i: number) => raw.slice(head + i * (MB + 16), head + (i + 1) * (MB + 16));
    await expect(decrypt(new Blob([raw.slice(0, head + 2 * (MB + 16))]), key)).rejects.toThrow(
      /damaged/,
    );
    await expect(
      decrypt(new Blob([raw.slice(0, head), part(0), part(0), part(2)]), key),
    ).rejects.toThrow(/damaged/);
    raw[raw.length - 20]! ^= 1;
    await expect(decrypt(new Blob([raw]), key)).rejects.toThrow(/damaged/);
  });

  it('asks again after a wrong password, and stops when the person gives up', async () => {
    const { file } = await seal(10);
    const prompt = vi.spyOn(dialogs, 'prompt').mockResolvedValueOnce('nope');
    prompt.mockResolvedValueOnce('pässword').mockResolvedValueOnce(null);
    expect((await backup.open(file, 'b.zip.enc'))!.size).toBe(10);
    expect(prompt.mock.calls[1]![0].label).toMatch(/does not open/);
    expect(await backup.open(file, 'b.zip.enc')).toBeNull();
    prompt.mockRestore();
  });
});

describe('which backups are kept', () => {
  it('keeps the newest of the last 7 days and of each month, and never touches other files', () => {
    const at = (day: string, time = '090000', id = 'abcd1234') => `W (${id}) ${day} ${time}.zip`;
    const days = Array.from({ length: 10 }, (_, i) => `2026-12-${String(i + 10)}`);
    const names = [
      'holiday photos.zip',
      at('2020-01-01', '090000', 'other999'),
      at('2026-10-02'),
      at('2026-10-30'),
      at('2026-11-15'),
      ...days.map((d) => at(d)),
      `${at('2026-12-19', '180000')}.enc`,
    ];
    expect(expired(names, 'abcd1234').sort()).toEqual(
      [
        at('2026-10-02'),
        at('2026-12-10'),
        at('2026-12-11'),
        at('2026-12-12'),
        at('2026-12-19'),
      ].sort(),
    );
  });
});

describe('daily backup', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(new Date(2026, 11, 1, 9));
    disk.files.clear();
    disk.lose = 0;
    disk.fail = false;
    await backup.turnOff();
    return () => vi.useRealTimers();
  });

  async function start() {
    const { ws } = await openWs();
    const doc = await ws.createFile(null, 'a.md', 'One');
    useApp.setState({ session: new WorkspaceSession(ws), phase: 'ready' });
    const stop = backup.watch();
    await vi.waitFor(() => expect(useBackup.getState().info).toEqual({}));
    return { ws, doc, stop };
  }
  /** Moves the clock and lets the regular check run to its end. */
  async function nextDay() {
    vi.setSystemTime(Date.now() + 86_400_000);
    vi.advanceTimersByTime(5 * 60_000);
    await new Promise((r) => setTimeout(r, 60));
  }

  it('backs up on a day something changed, and only then', async () => {
    const { ws, doc, stop } = await start();
    await backup.start('D:/Safe', 'open sesame');
    expect([...disk.files.keys()]).toEqual([
      expect.stringMatching(/^My Work- 2026 \(\w{8}\) 2026-12-01 090000\.zip\.enc$/),
    ]);

    await nextDay();
    expect(disk.files.size).toBe(1);

    await ws.saveText(doc.id, 'Two');
    await nextDay();
    expect(disk.files.size).toBe(2);
    const [file] = [...disk.files.values()].slice(-1);
    // This device made it, so it opens without asking.
    const zip = await backup.open(new Blob([file as Uint8Array<ArrayBuffer>]), 'x');
    expect(await (await readZip(zip!))[0]!.file!.text()).toBe('Two');

    // Someone deleted the latest backup: a new one is made although nothing changed.
    disk.files.delete([...disk.files.keys()].pop()!);
    await nextDay();
    expect(disk.files.size).toBe(2);
    stop();
  });

  it('says so when a backup fails or is cut short, and keeps the older ones', async () => {
    const { stop } = await start();
    await backup.start('D:/Safe', 'open sesame');
    const [good] = [...disk.files.keys()];
    vi.setSystemTime(Date.now() + 1000);
    disk.fail = true;
    await backup.now();
    expect(useBackup.getState()).toMatchObject({
      state: 'error',
      error: 'No space left on device',
    });
    disk.fail = false;
    disk.lose = 10;
    await backup.now();
    expect(useBackup.getState().state).toBe('error');
    expect(useBackup.getState().info.file).toBe(good);
    expect([...disk.files.keys()]).toEqual([good]);
    stop();
  });
});
