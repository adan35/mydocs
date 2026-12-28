/** Text for reading aloud, in short pieces: Chrome goes silent partway through long ones. */
export function speechChunks(text: string, max = 200): string[] {
  const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' });
  const out: string[] = [];
  for (const line of text.split('\n'))
    for (const { segment } of sentences.segment(line)) {
      let rest = segment.trim();
      while (rest.length > max) {
        const space = rest.lastIndexOf(' ', max);
        const cut = space > 0 ? space : max;
        out.push(rest.slice(0, cut).trim());
        rest = rest.slice(cut).trim();
      }
      // Marks on their own would be spelled out or read as silence.
      if (/[\p{L}\p{N}]/u.test(rest)) out.push(rest);
    }
  return out;
}
