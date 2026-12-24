import type { MarkdownIt } from 'markdown-it';

/**
 * Obsidian syntax that is written for the author, not the reader: `%%comments%%` and
 * `^block-id` markers. Shared by the preview and the format converters, so neither ever
 * reaches a reader. The tokens carry no content; a block id leaves an anchor for
 * `[[Note#^id]]` links.
 */
export function obsidianMarkers(md: MarkdownIt) {
  // A line starting with %% hides everything up to the next %%. Unclosed, it stays visible.
  md.block.ruler.before(
    'fence',
    'md_comment',
    (state, startLine, endLine, silent) => {
      const lineAt = (n: number) =>
        state.src.slice(state.bMarks[n]! + state.tShift[n]!, state.eMarks[n]);
      if (state.sCount[startLine]! - state.blkIndent >= 4) return false;
      const first = lineAt(startLine);
      if (!first.startsWith('%%')) return false;
      let last = startLine;
      const sameLine = first.indexOf('%%', 2);
      if (sameLine !== -1) {
        // `%%note%% text` is prose with a comment in it; inside a paragraph so is `%%note%%`.
        if (silent || first.slice(sameLine + 2).trim()) return false;
      } else {
        do {
          last++;
          if (last >= endLine || state.sCount[last]! < state.blkIndent) return false;
        } while (!lineAt(last).includes('%%'));
        const rest = lineAt(last);
        // Text after the closing marker would be lost with the block: leave it all visible.
        if (rest.slice(rest.indexOf('%%') + 2).trim()) return false;
      }
      if (silent) return true;
      state.push('md_comment', '', 0);
      state.line = last + 1;
      return true;
    },
    { alt: ['paragraph', 'blockquote', 'list'] },
  );
  md.inline.ruler.before('emphasis', 'md_comment', (state, silent) => {
    if (!state.src.startsWith('%%', state.pos)) return false;
    const m = /^%%[^\n]+?%%/.exec(state.src.slice(state.pos, state.posMax));
    if (!m) return false;
    if (!silent) state.push('md_comment', '', 0);
    state.pos += m[0].length;
    return true;
  });
  md.inline.ruler.before('emphasis', 'block_id', (state, silent) => {
    const { src, pos } = state;
    if (src[pos] !== '^' || (pos > 0 && !/\s/.test(src[pos - 1]!))) return false;
    const m = /^\^([a-z0-9-]+)\s*$/i.exec(src.slice(pos));
    if (!m) return false;
    if (!silent) state.push('block_id', '', 0).meta = { id: m[1]!.toLowerCase() };
    state.pos = src.length;
    return true;
  });
  md.renderer.rules.md_comment = () => '';
  md.renderer.rules.block_id = (tokens, idx) =>
    `<span data-heading="^${(tokens[idx]!.meta as { id: string }).id}"></span>`;
}
