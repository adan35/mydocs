import { afterEach, describe, expect, it } from 'vitest';
import { strFromU8 } from 'fflate';
import { MemoryProvider } from '@/storage/memory';
import { Workspace } from './workspace';
import { buildSite } from './publish';

// These load the Markdown renderer, which is slow in the test environment.
const TIMEOUT = 60_000;

async function setup() {
  const provider = new MemoryProvider();
  const info = await provider.create('Test');
  const ws = await Workspace.open(await provider.open(info.id));
  return ws;
}

async function fixture() {
  const ws = await setup();
  const guides = await ws.createFolder(null, 'Guides');
  const assets = await ws.createFolder(null, 'assets');
  const home = await ws.createFile(
    null,
    'Home.md',
    '# Home\n\nRead the [guide](./Guides/Guide.md), [[Guide]] and [the web](https://example.com). Out: [private](./Private.md).\n\n![Logo](./assets/logo.png)',
  );
  await ws.createFile(guides.id, 'Guide.md', '# Guide\n\nBack to [Home](../Home.md).');
  const setupPage = await ws.createFile(
    guides.id,
    'Setup Guide.md',
    '---\naliases: [Setup]\n---\n# Setup\n',
  );
  await ws.createFile(null, 'Private.md', '# Private\n');
  await ws.createFile(assets.id, 'logo.png', new Blob([new Uint8Array([137, 80, 78, 71])]));
  return { ws, guides, home, setupPage };
}

const page = (files: Record<string, Uint8Array>, name: string) => strFromU8(files[name]!);

describe('publish as a website', () => {
  afterEach(async () => {
    const { useApp } = await import('./app-store');
    useApp.setState({ session: null } as never);
  });

  it(
    'makes a page per document, with links, wiki links and images pointing at site files',
    async () => {
      const { ws } = await fixture();
      const { files, pages } = await buildSite(ws, { rootId: null });
      expect(pages).toBe(4);
      const home = page(files, 'Home.html');
      expect(home).toContain('href="./Guides/Guide.html"');
      expect(home).toContain('href="https://example.com"');
      expect(home).toContain('src="./assets/logo.png"');
      expect(home).toContain('Made with My Doc');
      expect(page(files, 'Guides/Guide.html')).toContain('href="../Home.html"');
      // Every page's bar leads back to the home page, one level up from a subfolder.
      expect(page(files, 'Guides/Guide.html')).toContain('href="../index.html"');
      // Binary files are copied in unchanged.
      expect([...files['assets/logo.png']!]).toEqual([137, 80, 78, 71]);
    },
    TIMEOUT,
  );

  it(
    'drops links that leave the published folder and copies nothing from outside it',
    async () => {
      const { ws, guides } = await fixture();
      const { files, pages } = await buildSite(ws, { rootId: guides.id });
      expect(pages).toBe(2);
      // Private.md and the image are inside the workspace but outside the folder.
      expect(files['Private.html']).toBeUndefined();
      expect(files['assets/logo.png']).toBeUndefined();
      expect(
        Object.keys(files)
          .filter((k) => k.endsWith('.html'))
          .sort(),
      ).toEqual(['Guides/Guide.html', 'Guides/Setup Guide.html', 'index.html']);
      const guide = page(files, 'Guides/Guide.html');
      expect(guide).toContain('Back to');
      expect(guide).not.toContain('href="../Home.html"');
    },
    TIMEOUT,
  );

  it(
    'resolves a wiki link by alias once the workspace is open in the app',
    async () => {
      const { ws, home } = await fixture();
      await ws.saveText(home.id, '---\naliases: [Start]\n---\n# Home\n\n[[Start]] and [[Setup]].');
      // Without the app's knowledge index only names resolve, so the alias link is dropped.
      const bare = await buildSite(ws, { rootId: null });
      expect(page(bare.files, 'Home.html')).not.toContain('Setup%20Guide.html');

      const { useApp } = await import('./app-store');
      const { WorkspaceSession } = await import('./session');
      const session = new WorkspaceSession(ws);
      await session.ready;
      useApp.setState({ session } as never);
      const { files } = await buildSite(ws, { rootId: null });
      const html = page(files, 'Home.html');
      expect(html).toContain('href="./Guides/Setup%20Guide.html"');
      expect(html).toContain('href="./Home.html"');
    },
    TIMEOUT,
  );

  it(
    'uses text that is not saved yet, and can leave the credit out',
    async () => {
      const { ws, guides } = await fixture();
      const { files } = await buildSite(ws, {
        rootId: guides.id,
        credit: false,
        drafts: new Map([[guides.id, 'ignored folder']]),
      });
      expect(page(files, 'index.html')).not.toContain('Made with My Doc');
      // A folder id in the drafts map is never a page.
      expect(page(files, 'Guides/Guide.html')).toContain('<h1');
    },
    TIMEOUT,
  );

  it(
    'the home page lists every page and keeps page text from ending the script early',
    async () => {
      const ws = await setup();
      await ws.createFile(null, 'A.md', '# Alpha\n\nPlain page.');
      await ws.createFile(null, 'B.md', '# Beta\n\nEvil </script><script>alert(1)</script> text.');
      const { files } = await buildSite(ws, { rootId: null, title: 'Garden' });
      const index = page(files, 'index.html');
      expect(index).toContain('<h1>Garden</h1>');
      expect(index).toContain('href="A.html"');
      expect(index.match(/<li>/g)).toHaveLength(2);
      // One script tag only: the embedded data can't close it.
      expect(index.match(/<script>/g)).toHaveLength(1);
      expect(index.match(/<\/script>/g)).toHaveLength(1);
      // Page text has its HTML stripped before it is embedded, so it can't open a tag either.
      expect(index).not.toContain('</script><script');
    },
    TIMEOUT,
  );

  it('a folder with no documents makes no site', async () => {
    const ws = await setup();
    const empty = await ws.createFolder(null, 'Empty');
    expect((await buildSite(ws, { rootId: empty.id })).pages).toBe(0);
  });
});
