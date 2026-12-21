import { describe, expect, it } from 'vitest';
import { extractAliases } from './frontmatter';

describe('extractAliases', () => {
  it('reads a list or a single string from front matter', () => {
    expect(extractAliases('---\naliases: [Setup, Install Guide]\n---\nbody')).toEqual([
      'Setup',
      'Install Guide',
    ]);
    expect(extractAliases('---\naliases: Setup\n---\n')).toEqual(['Setup']);
  });

  it('returns nothing without aliases or front matter, and for non-Markdown files', () => {
    expect(extractAliases('# Title')).toEqual([]);
    expect(extractAliases('---\ntitle: x\n---\n')).toEqual([]);
    expect(extractAliases('---\naliases: [Setup]\n---\n', 'notes.txt')).toEqual([]);
  });

  it('drops aliases a wiki link could not hold, and duplicates', () => {
    expect(
      extractAliases(
        '---\naliases: ["", "  ", "a|b", "a#b", "[[x]]", "Setup", "setup", 3, null]\n---\n',
      ),
    ).toEqual(['Setup']);
  });

  it('keeps an alias that is also the name of the file without harm', () => {
    expect(extractAliases('---\naliases: Guide\n---\n', 'Guide.md')).toEqual(['Guide']);
  });
});
