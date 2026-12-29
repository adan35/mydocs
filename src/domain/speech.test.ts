import { expect, it } from 'vitest';
import { speechChunks } from './speech';

it('cuts text into short pieces without losing words', () => {
  const long = Array.from({ length: 80 }, (_, i) => `word${i}`).join(' ');
  const text = `First one. Second one!\n---\n\n${long}\n${'x'.repeat(450)}`;
  const chunks = speechChunks(text);
  expect(chunks.slice(0, 2)).toEqual(['First one.', 'Second one!']);
  expect(Math.max(...chunks.map((c) => c.length))).toBeLessThanOrEqual(200);
  expect(chunks.join('').replace(/\s/g, '')).toBe(text.replace(/\s|-/g, ''));
});
