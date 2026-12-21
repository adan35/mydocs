import { describe, expect, it } from 'vitest';
import { cleanClip, clipBody } from './clipper';
import { quoteSource } from '@/domain/quote';

const NOON = new Date(2026, 11, 21, 12).getTime();

describe('clipper', () => {
  it('cleans what the address carries: one-line title, bounded text, a real address or none', () => {
    const clip = cleanClip({
      title: '  A  very\n long   title  ',
      url: 'https://a.b/c',
      text: ' a\r\nb ',
    });
    expect(clip).toEqual({ title: 'A very long title', url: 'https://a.b/c', text: 'a\nb' });
    expect(cleanClip({ title: 'x', url: 'javascript:alert(1)', text: '' }).url).toBe('');
    const long = cleanClip({ title: 'x'.repeat(500), url: '', text: 't'.repeat(9000) });
    expect(long.title).toHaveLength(120);
    expect(long.text).toHaveLength(6000);
  });

  it('writes a note with the source, the date and the selected text as a quote', () => {
    expect(clipBody({ title: 'Docs', url: 'https://a.b/c', text: 'first\nsecond' }, NOON)).toBe(
      '---\nsource: "https://a.b/c"\nclipped: 2026-12-21\n---\n\n# Docs\n\n> first\n> second\n\nSaved from [Docs](https://a.b/c) on 2026-12-21.\n',
    );
    // No selection: just the link. A title with a quote in it stays a valid address line.
    const body = clipBody({ title: 'It "works"', url: 'https://a.b/"q"', text: '' }, NOON);
    expect(body).toContain('source: "https://a.b/\\"q\\""');
    expect(body).not.toContain('>');
  });

  it('the bookmarklet opens this app with the page details and leaves the page alone', async () => {
    const { bookmarklet } = await import('./clipper');
    const code = bookmarklet('https://notes.example/app/#/home');
    expect(code.startsWith('javascript:(function(){')).toBe(true);
    expect(code).toContain('"https://notes.example/app/"');
    expect(code).not.toContain('#/home');
    expect(code).toContain("'#/clip?title='+encodeURIComponent(document.title");
    expect(code).toContain("'mydoc-clip'");
  });
});

describe('quoteSource', () => {
  const text = '# Title\n\nFirst line of the paragraph\nsecond line here\n\n- one\n- two\n\nAfter';

  it('returns the selection when there is one', () => {
    const from = text.indexOf('First');
    expect(quoteSource(text, from, from + 10)).toBe('First line');
  });

  it('uses the whole paragraph under the caret', () => {
    const at = text.indexOf('second');
    expect(quoteSource(text, at, at)).toBe('First line of the paragraph\nsecond line here');
  });

  it('keeps a list whole, and takes the paragraph after a lone heading', () => {
    const li = text.indexOf('two');
    expect(quoteSource(text, li, li)).toBe('- one\n- two');
    const h = text.indexOf('Title');
    expect(quoteSource(text, h, h)).toBe(
      '# Title\n\nFirst line of the paragraph\nsecond line here',
    );
  });

  it('is empty at the end of an empty document', () => {
    expect(quoteSource('', 0, 0)).toBe('');
  });
});
