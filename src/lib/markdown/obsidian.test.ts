import { describe, expect, it } from 'vitest';
import { markdownToAst } from '@/lib/convert/markdown';
import { stripComments } from '@/domain/markdown-scan';
import { sectionOf, wikiAnchor } from '@/domain/outline';
import { extractLinks } from '@/domain/links';
import { renderInlineMarkdown, renderMarkdown } from './render';
import { serializeInline } from './rich';

const dom = (md: string) => {
  const root = document.createElement('div');
  root.innerHTML = renderMarkdown(md).html;
  return root;
};

describe('comments', () => {
  const md =
    'Seen %%secret%% text\n\n%%\nhidden\n\n# not a heading\n%%\n\nAfter `%%code%%`\n\n%%one line%%\n\nEnd';
  it('are hidden in the preview, converted files and plain text, but not in code', () => {
    for (const out of [
      dom(md).textContent!,
      JSON.stringify(markdownToAst(md)),
      stripComments(md),
    ]) {
      expect(out).not.toMatch(/secret|hidden|not a heading|one line/);
      expect(out).toContain('%%code%%');
      expect(out).toContain('Seen');
      expect(out).toContain('End');
    }
  });
  it('stay visible when never closed', () => {
    expect(dom('a\n\n%% open\n\nb').textContent).toContain('%% open');
    expect(stripComments('a\n\n%% open\n\nb')).toBe('a\n\n%% open\n\nb');
    expect(dom('%%\nx\n%% tail\n\nb').textContent).toContain('tail');
  });
  it('make their block editable as source only, so an edit never drops them', () => {
    expect(renderMarkdown('Text %%c%% more').inlines[0]?.sourceOnly).toBe(true);
    expect(renderMarkdown('Text more ^ab-1').inlines[0]?.sourceOnly).toBe(true);
    expect(renderMarkdown('Text more').inlines[0]?.sourceOnly).toBeUndefined();
  });
});

describe('callouts', () => {
  it('fold with - and +, and use Obsidian aliases', () => {
    const d = dom(
      '> [!faq]- Can it **fold**?\n> Yes.\n>\n> - item\n\n> [!hint]+ Open\n\n> [!my-kind]\n> x',
    );
    const [closed, open] = d.querySelectorAll('details');
    expect(closed!.open).toBe(false);
    expect(closed!.className).toBe('callout callout-question');
    expect(closed!.querySelector('summary')!.textContent).toBe('Can it fold?');
    expect(closed!.querySelector('summary strong')).not.toBeNull();
    expect(closed!.querySelector('p')!.textContent).toBe('Yes.');
    expect(closed!.querySelector('li')).not.toBeNull();
    expect(open!.open).toBe(true);
    expect(open!.children).toHaveLength(1);
    expect(d.querySelector('blockquote .callout-title')!.textContent).toBe('My kind');
  });
  it('nest', () => {
    const d = dom('> [!note]- Outer\n> > [!tip]- Inner\n> > deep\n\nafter');
    expect(d.querySelector('details details p')!.textContent).toBe('deep');
    expect(d.lastElementChild!.textContent).toBe('after');
  });
});

describe('links, embeds and images', () => {
  it('links to headings of the same document', () => {
    const a = dom('[[#My Part]] and [[Note#A#B]]').querySelectorAll('a');
    expect(a[0]!.getAttribute('href')).toBe('#my-part');
    expect(a[0]!.textContent).toBe('My Part');
    expect(a[1]!.getAttribute('href')).toBe('Note.md#b');
    expect(wikiAnchor('^Ab1')).toBe('^ab1');
  });
  it('marks embeds and sizes images', () => {
    const d = dom('![[Note#Part]] [[Plain]] ![[a.png|Cat|300]] ![b|100x145](b.png)');
    expect([...d.querySelectorAll('a')].map((a) => a.dataset.embed)).toEqual(['', undefined]);
    const [a, b] = d.querySelectorAll('img');
    expect([a!.alt, a!.getAttribute('width'), a!.getAttribute('height')]).toEqual([
      'Cat',
      '300',
      null,
    ]);
    expect([b!.alt, b!.getAttribute('width'), b!.getAttribute('height')]).toEqual([
      'b',
      '100',
      '145',
    ]);
  });
  it('keeps a number as alt text', () => {
    const img = dom('![1](shot.png)').querySelector('img')!;
    expect([img.alt, img.getAttribute('width')]).toEqual(['1', null]);
  });
  it('survive rich editing unchanged', () => {
    for (const md of [
      'x ![[Note]] y ![[Note#Part|Label]]',
      '![[a.png|300]] ![[a.png|Cat|300x200]] ![b|100](b.png)',
      '[[#My Part]] and [[Note#A#B]]',
      'typed \\%\\%',
    ]) {
      const out = serializeInline(dom(md).querySelector('[data-inline]')!);
      expect(out).toBe(md);
      expect(renderInlineMarkdown(out)).toBe(renderInlineMarkdown(md));
    }
  });
  it('reads labelled links in tables', () => {
    const md = '| a |\n|---|\n| [[Note\\|Label]] |';
    const [link] = extractLinks(md);
    expect(link!.target).toBe('Note');
    expect(md.slice(link!.start, link!.end)).toBe('Note');
  });
});

describe('sectionOf', () => {
  const src =
    '# Top\nintro\n\n## A\none\n\n### A1\ntwo\n\n## B\npara\nend ^p1\n\n- x\n- y ^li\n  - z\n- w\n\n| t |\n|---|\n| 1 |\n\n^tab\n';
  it('takes a heading with everything under it', () => {
    expect(sectionOf(src, 'A')).toBe('## A\none\n\n### A1\ntwo\n');
    expect(sectionOf(src, 'Top#A1')).toBe('### A1\ntwo\n');
    expect(sectionOf(src, 'Nope')).toBeNull();
  });
  it('takes a marked block', () => {
    expect(sectionOf(src, '^p1')).toBe('para\nend ^p1');
    expect(sectionOf(src, '^li')).toBe('- y ^li\n  - z');
    expect(sectionOf(src, '^tab')).toContain('| 1 |');
    expect(sectionOf(src, '^none')).toBeNull();
  });
});
