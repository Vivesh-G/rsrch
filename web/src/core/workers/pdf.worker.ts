import { chunkPages, DEFAULT_CHUNK_OVERLAP, MAX_CHUNK_CHARS, type RawPageChunk } from '../chunker';

export interface PdfExtractRequest {
  id: string;
  buffer: ArrayBuffer;
  maxChunkSize?: number;
  overlap?: number;
}

export interface PdfExtractResponse {
  id: string;
  ok: boolean;
  pageCount: number;
  chunks: RawPageChunk[];
  error?: string;
}

/**
 * Extract per-page text from a PDF ArrayBuffer using `pdfjs-dist` and split
 * into section-aware chunks. Safe to call in either a Web Worker or main thread.
 */
export async function extractAndChunkPdf(
  buffer: ArrayBuffer,
  maxChunkSize: number = MAX_CHUNK_CHARS,
  overlap: number = DEFAULT_CHUNK_OVERLAP,
): Promise<{ pageCount: number; chunks: RawPageChunk[] }> {
  const pdfjs = await import('pdfjs-dist');
  if (!pdfjs.GlobalWorkerOptions.workerSrc && typeof window !== 'undefined') {
    const workerMod = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
    pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;
  }
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useWorkerFetch: false,
    disableFontFace: true,
  });

  const pdfDoc = await loadingTask.promise;
  try {
    const pageCount = pdfDoc.numPages;
    const pageTexts: string[] = [];

    for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
      const page = await pdfDoc.getPage(pageNum);
      try {
        const textContent = await page.getTextContent();
        const lines: string[] = [];
        let currentLine = '';

        for (const item of textContent.items) {
          if (!('str' in item)) continue;
          currentLine += item.str;
          if ('hasEOL' in item && item.hasEOL) {
            lines.push(currentLine);
            currentLine = '';
          } else if (item.str && !item.str.endsWith(' ')) {
            currentLine += ' ';
          }
        }
        if (currentLine.trim()) lines.push(currentLine);
        pageTexts.push(lines.join('\n'));
      } finally {
        page.cleanup();
      }
    }

    return {
      pageCount,
      chunks: chunkPages(pageTexts, maxChunkSize, overlap),
    };
  } finally {
    await pdfDoc.destroy();
  }
}

// Web Worker message handler (only attached when executing inside a DedicatedWorkerGlobalScope)
const workerScope = typeof self !== 'undefined' && typeof window === 'undefined'
  ? (self as unknown as DedicatedWorkerGlobalScope)
  : null;

if (workerScope) {
  workerScope.onmessage = async (event: MessageEvent<PdfExtractRequest>) => {
    const { id, buffer, maxChunkSize, overlap } = event.data;
    try {
      const { pageCount, chunks } = await extractAndChunkPdf(buffer, maxChunkSize, overlap);
      const reply: PdfExtractResponse = { id, ok: true, pageCount, chunks };
      workerScope.postMessage(reply);
    } catch (err) {
      const reply: PdfExtractResponse = {
        id,
        ok: false,
        pageCount: 0,
        chunks: [],
        error: err instanceof Error ? err.message : 'PDF extraction failed',
      };
      workerScope.postMessage(reply);
    }
  };
}
