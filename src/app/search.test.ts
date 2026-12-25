import { describe, expect, it } from 'vitest';
import { findFirstMatch, makeSnippet, markdownToPlainText, SearchIndex } from './search';
import { Tree } from '@/domain/tree';
import type { Entry } from '@/domain/types';

describe('search snippets', () => {
  it('strip Markdown syntax but keep the words', () => {
    const plain = markdownToPlainText(
      [
        '---',
        'tags: [exam]',
        '---',
        '# Heading **bold**',
        '> quote with [a link](./a.md), [[Note#Part|an alias]] and ![a picture](x.png)',
        '- [ ] task _em_ snake_case *star* `code`',
        '| a | b |',
        '| --- | --- |',
        '```js',
        'const RATE_LIMIT = 1;',
        '```',
      ].join('\n'),
    );
    expect(plain.split('\n')).toEqual([
      'Heading bold',
      'quote with a link, an alias and a picture',
      'task em snake_case star code',
      'a · b',
      'const RATE_LIMIT = 1;',
    ]);
  });

  it('find the first match, preferring the longest term, ignoring case', () => {
    expect(findFirstMatch('Alpha BETAMAX beta', ['beta', 'betamax'])).toEqual({
      from: 6,
      to: 13,
    });
    expect(findFirstMatch('nothing here', ['zebra'])).toBeNull();
  });
});

describe('search operators', () => {
  const now = Date.now();
  const mk = (
    id: string,
    name: string,
    parentId: string | null,
    kind: 'file' | 'folder' = 'file',
    age = 0,
  ): Entry => ({
    id,
    kind,
    parentId,
    name,
    createdAt: now - age,
    updatedAt: now - age,
    size: 0,
  });
  const entries = [
    mk('f1', 'Projects', null, 'folder'),
    mk('a', 'Product Requirements.md', 'f1'),
    mk('b', 'Auth design.md', 'f1', 'file', 40 * 86_400_000),
    mk('c', 'Ideas.md', null),
  ];
  const tree = new Tree(entries);
  const index = new SearchIndex();
  index.upsert(
    'a',
    'Product Requirements.md',
    'Projects/Product Requirements.md',
    'Login uses a token refresh flow. Draft.',
    ['spec'],
  );
  index.upsert(
    'b',
    'Auth design.md',
    'Projects/Auth design.md',
    'We refresh the token on expiry.',
    ['spec', 'security/auth'],
  );
  index.upsert('c', 'Ideas.md', 'Ideas.md', 'Token ideas and refresh thoughts.', ['idea']);
  const ids = (q: string) =>
    index
      .search(q, tree)
      .map((h) => h.id)
      .sort();

  it('finds documents by name fragments', () => {
    expect(ids('prod req')).toEqual(['a']);
  });

  it('filters by tag (including nested tags), folder, phrase, exclusion and date', () => {
    expect(ids('token tag:spec')).toEqual(['a', 'b']);
    expect(ids('tag:security')).toEqual(['b']);
    expect(ids('token folder:projects')).toEqual(['a', 'b']);
    expect(ids('"token refresh"')).toEqual(['a']);
    expect(ids('token -draft')).toEqual(['b', 'c']);
    expect(ids('token modified:month')).toEqual(['a', 'c']);
    expect(ids('type:md tag:idea')).toEqual(['c']);
  });
});

describe('smart matching', () => {
  const now = Date.now();
  const docs: Record<string, string> = {
    'Farm.md': 'cows',
    'Notes.md': 'Fill in the form today',
    'Quotes.md': 'She said “refund” and left—quickly…done',
    'Resume.md': 'Mon résumé et le cafe\u0301',
    'Policy.md': 'Our company policy on refunds',
    'Code.md': 'const rateLimit = 5; // C++ and party',
    'CJK.md': '今天的会议记录',
    'Urdu.md': 'یہ معاہدہ، ضروری ہے۔',
    'Bold.md': 'the **signed** contract is\nready now',
    'Price.md': 'Total due 1,234.50 on invoice INV-2024-001',
    'Other.md': '1 of 234 pages, 50 items; 2024 plan 001 inv',
    'Decision.md': 'We decided the budget is 40k',
    'Untitled 3.md': '# Hiring plan\n\nx',
    'Noise.md': 'plan the hiring, hiring first, then plan, plan again',
    'finalreport.txt': 'x',
    'Long.txt': `${'filler words '.repeat(90_000)}needleword`,
  };
  const names = Object.keys(docs);
  const tree = new Tree(
    names.map((name) => ({
      id: name,
      kind: 'file' as const,
      parentId: null,
      name,
      createdAt: now,
      updatedAt: now,
      size: 0,
    })),
  );
  const index = new SearchIndex();
  for (const n of names) index.upsert(n, n, n, docs[n]!, []);
  const find = (q: string) => index.search(q, tree);
  const exact = (q: string) =>
    find(q)
      .filter((h) => !h.close)
      .map((h) => h.id);

  it('puts exact words above lookalikes, and marks those as close', () => {
    expect(exact('form')).toEqual(['Notes.md']);
    expect(find('form').map((h) => [h.id, !!h.close])).toContainEqual(['Farm.md', true]);
    expect(find('budgte').map((h) => [h.id, h.close])).toEqual([['Decision.md', true]]);
  });

  it.each([
    ['refund', ['Policy.md', 'Quotes.md']],
    ['quickly', ['Quotes.md']],
    ['resume', ['Resume.md']],
    ['cafe', ['Resume.md']],
    ['company policies', ['Policy.md']],
    ['deciding budgets', ['Decision.md']],
    ['limit', ['Code.md']],
    ['C++', ['Code.md']],
    ['会议', ['CJK.md']],
    ['会议记录', ['CJK.md']],
    ['ضروری', ['Urdu.md']],
    ['"signed contract"', ['Bold.md']],
    ['"contract is ready"', ['Bold.md']],
    ['"art"', []],
    ['1234.50', ['Price.md']],
    ['1,234.5', ['Price.md']],
    ['what did we decide about the budget', ['Decision.md']],
    ['needleword', ['Long.txt']],
    ['report', ['finalreport.txt']],
    ['code -art', ['Code.md']],
    ['invoice type:word', []],
  ])('finds %s', (query, expected) => {
    const got = exact(query);
    expect(query === 'C++' ? got.slice(0, 1) : [...got].sort()).toEqual(expected);
  });

  it('ranks words standing together, in headings and in names, first', () => {
    expect(exact('hiring plan')).toEqual(['Untitled 3.md', 'Noise.md']);
    expect(exact('INV-2024-001')[0]).toBe('Price.md');
  });

  it('shows the snippet as written, and where most of the words are', () => {
    const cafe = find('cafe')[0]!.snippet!;
    expect(cafe.highlights.map(([a, b]) => cafe.text.slice(a, b))).toEqual(['café']);
    const text = `budget ${'x '.repeat(300)}the marketing budget for 2027 ${'y '.repeat(300)}`;
    expect(makeSnippet(text, ['budget', 'marketing', '2027'])!.text).toContain(
      'marketing budget for 2027',
    );
  });

  it('says which page, sheet and row a match is on', () => {
    const files = new SearchIndex();
    const add = (name: string, text: string) => files.upsert(name, name, name, text, []);
    add('Contract.pdf', 'intro\fterms\fpenalty clause\fend');
    add('Costs.xlsx', 'Summary\nTotal\fDetail\nItem · Cost\n\nPenalty · 40');
    const all = new Tree(
      ['Contract.pdf', 'Costs.xlsx'].map((name) => ({ ...tree.get('Farm.md')!, id: name, name })),
    );
    const places = Object.fromEntries(files.search('penalty', all).map((h) => [h.id, h.place]));
    expect(places).toEqual({
      'Contract.pdf': { kind: 'page', n: 3 },
      'Costs.xlsx': { kind: 'sheet', n: 2, name: 'Detail', row: 3 },
    });
    expect(files.search('penalty', all).map((h) => h.snippet?.text)).toContain('Penalty · 40');
    expect(files.search('penalty type:excel', all).map((h) => h.id)).toEqual(['Costs.xlsx']);
  });
});
