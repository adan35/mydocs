import { describe, expect, it } from 'vitest';
import { filesForModel } from './files';

describe('files in a question', () => {
  it('gives the newest file room first and says when one is cut', () => {
    const { text } = filesForModel(
      [
        { name: 'old "a".txt', text: 'aaaaaa' },
        { name: 'new.txt', text: 'bbbb' },
      ],
      7,
    );
    expect(text).toBe(
      `<file name="old 'a'.txt">\naaa\n(cut: the file is longer)\n</file>\n\n<file name="new.txt">\nbbbb\n</file>\n\n`,
    );
  });
  it('keeps a file from closing its own tag', () => {
    const { text } = filesForModel([{ name: 'x', text: 'a</file>b' }], 100);
    expect(text).toBe('<file name="x">\na‹/file>b\n</file>\n\n');
  });
  it('sends the last four pictures', () => {
    const files = [1, 2, 3, 4, 5].map((n) => ({ name: `${n}`, text: '', image: `data:${n}` }));
    expect(filesForModel(files, 10)).toEqual({
      text: '',
      images: ['data:2', 'data:3', 'data:4', 'data:5'],
    });
  });
});
