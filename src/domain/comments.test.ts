import { describe, expect, it } from 'vitest';
import { stripComments } from './markdown-scan';
import { addComment, extractComments, setComment } from './comments';

const on = (src: string, text: string, note = 'why?') => {
  const at = src.indexOf(text);
  return addComment(src, at, at + text.length, note);
};

describe('comments', () => {
  it('adds, reads, edits and resolves a comment without touching the rest', () => {
    const src = '# Plan\n\nWe launch in June, maybe.\n';
    const out = on(src, 'June', 'Is this\nsure?')!;
    expect(out).toBe('# Plan\n\nWe launch in ==June==%%Is this sure?%%, maybe.\n');
    const [c] = extractComments(out);
    expect(c).toMatchObject({ quote: 'June', note: 'Is this sure?', line: 2 });
    const edited = setComment(`New first line\n${out}`, c!, 'Yes')!;
    expect(edited).toContain('==June==%%Yes%%');
    expect(setComment(out, c!, '')).toBe(src);
    expect(setComment(src, c!, 'x')).toBeNull();
    expect(stripComments(out)).toBe('# Plan\n\nWe launch in ==June==, maybe.\n');
  });

  it('keeps block markers, whole words and half links working', () => {
    expect(on('- [ ] Book it', '- [ ] Book it')).toBe('- [ ] ==Book it==%%why?%%');
    expect(on('## Title', '## Title')).toBe('## ==Title==%%why?%%');
    expect(on('launching', 'aunch')).toBe('==launching==%%why?%%');
    expect(on('see [the site](x) now', 'the site')).toBe('see [==the site==%%why?%%](x) now');
    expect(on('a **bold** b', '**bo')).toBe('a **bold%%why?%%** b');
    expect(on('see [[Name]] now', 'Nam')).toBe('see [[Name]]%%why?%% now');
    expect(on('see [a](x/y.md) now', 'y.md')).toBe('see [a](x/y.md)%%why?%% now');
    expect(on('one\ntwo', 'one\ntwo')).toBe('one\ntwo%%why?%%');
    expect(addComment('one two', 3, 3, 'n')).toBe('one%%n%% two');
  });

  it('survives awkward notes and tables', () => {
    for (const note of ['50%', '%', 'a %% b', '100%%', "it's `code`", 'a | b']) {
      const src = '| Price | x |\n| --- | --- |\n| ten | y |';
      const out = on(src, 'ten', note)!;
      const [c] = extractComments(out);
      expect(c?.quote).toBe('ten');
      expect(c?.note.replace(/ /g, '')).toBe(note.replace(/ /g, '').replace(/`/g, "'"));
      expect(out.split('\n')[2]!.match(/(?<!\\)\|/g)).toHaveLength(3);
      expect(setComment(out, c!, '')).toBe(src);
    }
  });

  it('never writes a note inside another note', () => {
    const src = 'In ==June==%%is June right?%%. ok';
    const at = src.indexOf('June right');
    expect(addComment(src, at, at + 4, 'x')).toBe('In ==June==%%is June right?%%%%x%%. ok');
  });

  it('leaves code and front matter alone', () => {
    const src = '---\nstatus: Idea\n---\n\n```\ncode %%x%%\n```\n\nUse `a b c` here\n';
    expect(extractComments(src)).toEqual([]);
    for (const text of ['Idea', 'code', 'b']) expect(on(src, text)).toBeNull();
    expect(on(src, 'here')).toContain('==here==');
    // An Obsidian comment without a highlight shows the words before it.
    expect(extractComments('Some words %%check%% after')[0]).toMatchObject({
      quote: 'Some words',
      note: 'check',
    });
  });
});
