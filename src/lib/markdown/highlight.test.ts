import { describe, expect, it } from 'vitest';
import { renderMarkdown, renderInlineMarkdown } from './render';
import { serializeInline } from './rich';

const html = (src: string) => renderMarkdown(src).html;

describe('==Highlight==', () => {
  it('renders a <mark> that survives sanitizing', () => {
    expect(html('a ==keep this== b')).toContain('<mark class="md-highlight">keep this</mark>');
  });

  it('keeps inline formatting inside the highlight', () => {
    expect(html('==**bold** and `code`==')).toContain(
      '<mark class="md-highlight"><strong>bold</strong> and <code>code</code></mark>',
    );
  });

  it('leaves text alone when it is not a highlight', () => {
    for (const src of ['a === b', 'a===b', '== trailing space ==', 'x==y', '==a', '==a=b==']) {
      expect(html(src)).not.toContain('<mark');
    }
  });

  it('is not read inside code', () => {
    expect(html('`==code==`')).toContain('==code==');
    expect(html('```\n==fence==\n```')).toContain('==fence==');
  });

  it('a raw <mark> from HTML keeps no highlight class', () => {
    expect(html('<mark>raw</mark>')).toContain('<mark>raw</mark>');
  });

  it('serializes back to the same Markdown from rich editing', () => {
    const src = 'some ==highlighted words== here';
    const rendered = renderInlineMarkdown(src);
    const host = document.createElement('div');
    host.innerHTML = rendered;
    expect(serializeInline(host)).toBe(src);
  });

  it('escapes == in ordinary text instead of making a highlight', () => {
    const host = document.createElement('div');
    host.textContent = 'a == b';
    expect(serializeInline(host)).toBe('a \\=\\= b');
  });
});
