import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { chunkPages, DEFAULT_CHUNK_OVERLAP, MAX_CHUNK_CHARS, type RawPageChunk } from '../chunker';

export async function extractAndChunkPdf(
  buffer: ArrayBuffer, maxChunkSize = MAX_CHUNK_CHARS, overlap = DEFAULT_CHUNK_OVERLAP,
): Promise<{ pageCount: number; chunks: RawPageChunk[] }> {
  const pdfjs = await import('pdfjs-dist');
  if (!pdfjs.GlobalWorkerOptions.workerSrc && typeof window !== 'undefined') {
    pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  }
  const pdfDoc = await pdfjs.getDocument({
    data: new Uint8Array(buffer), useWorkerFetch: false, disableFontFace: true,
  }).promise;

  try {
    const pageTexts: string[] = [];
    for (let p = 1; p <= pdfDoc.numPages; p++) {
      const page = await pdfDoc.getPage(p);
      try {
        const { items } = await page.getTextContent();
        const lines: string[] = [];
        let cur = '';
        for (const item of items) {
          if (!('str' in item)) continue;
          cur += item.str;
          if ('hasEOL' in item && item.hasEOL) { lines.push(cur); cur = ''; }
          else if (item.str && !item.str.endsWith(' ')) cur += ' ';
        }
        if (cur.trim()) lines.push(cur);
        pageTexts.push(lines.join('\n'));
      } finally {
        page.cleanup();
      }
    }
    return { pageCount: pdfDoc.numPages, chunks: chunkPages(pageTexts, maxChunkSize, overlap) };
  } finally {
    await pdfDoc.destroy();
  }
}
