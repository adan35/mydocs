import { extensionOf } from '@/domain/names';
import { inlineText, type Block, type DocAst } from './convert/doc-ast';
import { docxToAst } from './convert/docx';
import { readSpreadsheet } from './convert/ops';
import { textValue, type Workbook } from './convert/workbook';
import { MAX_FILE_TEXT, OFFICE_TEXT_EXTENSIONS, officeText, type FileText } from './office-text';

export function fileText(data: Uint8Array, name: string): FileText {
  const ext = extensionOf(name);
  const read = (): FileText => {
    if (ext === 'docx') return docText(docxToAst(data).ast);
    if (ext === 'xlsx' || ext === 'xls')
      return { text: workbookText(readSpreadsheet(data).workbook) };
    if (OFFICE_TEXT_EXTENSIONS.has(ext)) {
      let slide = 1;
      const lines = officeText(data, name).map((line) => {
        if (ext !== 'pptx' || line !== `Slide ${slide}`) return line;
        return slide++ === 1 ? '' : '\f';
      });
      return { text: lines.join('\n') };
    }
    throw new Error('This file type has no text to read.');
  };
  const out = read();
  return { ...out, text: out.text.slice(0, MAX_FILE_TEXT) };
}

function docText(ast: DocAst): FileText {
  const headings: string[] = ast.meta.title ? [ast.meta.title] : [];
  const lines = (blocks: Block[]): string[] =>
    blocks.flatMap((b) => {
      switch (b.type) {
        case 'heading':
          headings.push(inlineText(b.inlines));
          return [inlineText(b.inlines)];
        case 'paragraph':
          return [inlineText(b.inlines)];
        case 'list':
          return b.items.flatMap((i) => lines(i.blocks));
        case 'quote':
          return lines(b.blocks);
        case 'table':
          return [b.header, ...b.rows].map((r) => r.map((c) => inlineText(c.inlines)).join(' · '));
        case 'code':
        case 'raw':
          return [b.text];
        case 'math':
          return [b.tex];
        default:
          return [];
      }
    });
  return { text: lines(ast.blocks).join('\n'), headings: headings.join('\n') };
}

/** One line per row, so a match's line number is its row. */
function workbookText(book: Workbook): string {
  const out: string[] = [];
  let size = 0;
  for (const sheet of book.sheets) {
    const lines = [sheet.name];
    for (const row of sheet.rows) {
      if (size > MAX_FILE_TEXT) break;
      let line = '';
      row?.forEach((cell) => {
        const value = textValue(cell).replace(/\s+/g, ' ').trim();
        if (value) line += line ? ` · ${value}` : value;
      });
      lines.push(line);
      size += line.length + 1;
    }
    out.push(lines.join('\n'));
  }
  return out.join('\f');
}
