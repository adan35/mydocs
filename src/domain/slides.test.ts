import { expect, it } from 'vitest';
import { splitSlides } from './slides';

it('splits at dividers, not at front matter, code or underlined headings', () => {
  const src =
    '---\nstatus: x\n---\n\n# One\n\n---\n\nTwo\n---\n\ntext\n\n```\n\n---\n```\n\n***\nThree\n\n---\n';
  expect(splitSlides(src)).toEqual(['# One', 'Two\n---\n\ntext\n\n```\n\n---\n```', 'Three']);
});

it('splits at big headings when there are no dividers', () => {
  expect(splitSlides('intro\n\n# A\n\n### small\n\n## B\nb')).toEqual([
    'intro',
    '# A\n\n### small',
    '## B\nb',
  ]);
  expect(splitSlides('just text')).toEqual(['just text']);
  expect(splitSlides('')).toEqual(['']);
});
