import type { PDFPageProxy, PDFWorker } from 'pdfjs-dist';
import { loadPdfJs, pdfAssets } from './pdfjs';
import { WorkerLost } from './convert/client';
import { MAX_FILE_TEXT, type FileText } from './office-text';

/**
 * A page's text with its line breaks; a word split over two lines is one word. pdf.js already
 * gives the spaces between words.
 */
export async function pageText(page: PDFPageProxy): Promise<string> {
  const { items } = await page.getTextContent();
  return items
    .map((it) => ('str' in it ? it.str + (it.hasEOL ? '\n' : '') : ''))
    .join('')
    .replace(/(\p{Ll})-\n(?=\p{Ll})/gu, '$1');
}

/** The words of a PDF, one form feed between pages. Throws for damaged or locked files. */
export async function pdfText(data: Uint8Array, timeoutMs: number): Promise<FileText> {
  const lib = await loadPdfJs();
  // Its own worker, so reading files for search never holds up a PDF being viewed.
  const worker: PDFWorker = new lib.PDFWorker();
  const task = lib.getDocument({ data, worker, enableXfa: false, ...pdfAssets() });
  let timer = 0;
  const late = new Promise<never>((_, reject) => {
    timer = window.setTimeout(
      () => reject(new WorkerLost('Reading the file took too long.')),
      timeoutMs,
    );
  });
  const read = async () => {
    const doc = await task.promise;
    let text = '';
    for (let n = 1; n <= doc.numPages && text.length < MAX_FILE_TEXT; n++) {
      const page = await doc.getPage(n);
      if (n > 1) text += '\f';
      text += await pageText(page);
      page.cleanup();
    }
    return { text };
  };
  try {
    return await Promise.race([read(), late]);
  } finally {
    clearTimeout(timer);
    void task.destroy().finally(() => worker.destroy());
  }
}
