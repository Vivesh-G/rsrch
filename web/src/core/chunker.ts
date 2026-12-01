export const MAX_CHUNK_CHARS = 1500;
export const DEFAULT_CHUNK_OVERLAP = 200;

export interface RawPageChunk {
  page: number;
  text: string;
  section: string | null;
}

const TITLE_MINOR_WORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'into',
  'of', 'on', 'or', 'the', 'to', 'via', 'vs', 'with',
]);

/**
 * Heuristic to detect section headings like "1. Introduction", "3.1 Methods",
 * "ABSTRACT", or "Related Work" while ignoring wrapped prose lines & acronyms.
 */
export function detectSectionTitle(text: string): string | null {
  const lines = text.trim().split('\n');
  for (const rawLine of lines.slice(0, 3)) {
    const line = rawLine.trim();
    if (!line || line.length >= 100) continue;
    if ('.?!;,'.includes(line[line.length - 1])) continue;

    // 1. Numbered sections: "1. Introduction", "3.1 Methods", "2 Background"
    if (/^\d+(?:\.\d+)*\.?\s+[A-Z]/.test(line)) {
      return line;
    }

    const core = line.split(':')[0].trim();
    if (!core) continue;

    const words = core.split(/\s+/);
    const alphaWords = words
      .map((w) => w.replace(/[^A-Za-z]/g, ''))
      .filter((w) => w.length > 0);
    if (alphaWords.length === 0) continue;

    // 2. ALL-CAPS headings (excluding short single-word acronyms like "NLP")
    if (line === line.toUpperCase() && /[A-Z]/.test(line) && line.length <= 80) {
      if (alphaWords.length >= 2 || alphaWords[0].length >= 4) {
        return line;
      }
      continue;
    }

    // 3. Short Title-Case headings
    if (
      core.length <= 60 &&
      words.length >= 1 &&
      words.length <= 7 &&
      /^[A-Z][a-zA-Z0-9\s\-,\(\)]+$/.test(core) &&
      alphaWords.some((w) => w.length >= 4) &&
      alphaWords.every(
        (w) =>
          (w[0] >= 'A' && w[0] <= 'Z') ||
          TITLE_MINOR_WORDS.has(w.toLowerCase()),
      )
    ) {
      return line;
    }
  }
  return null;
}

function trailingOverlap(prev: string, budget: number): string {
  if (budget <= 0 || !prev) return '';
  if (prev.length <= budget) return prev;
  let tail = prev.slice(prev.length - budget);
  const sp = tail.indexOf(' ');
  if (sp > 0 && sp < tail.length - 1) {
    tail = tail.slice(sp + 1);
  }
  return tail.trim();
}

/**
 * Split text into chunks by paragraphs, strictly respecting `maxChunkSize`
 * even when prepending overlap from the preceding segment.
 */
export function splitAtParagraphs(
  text: string,
  maxChunkSize: number = MAX_CHUNK_CHARS,
  overlap: number = DEFAULT_CHUNK_OVERLAP,
): string[] {
  const paragraphs = text.split(/\n\s*\n/);
  const chunks: string[] = [];
  let currentChunk: string[] = [];
  let currentLen = 0;

  const appendSegment = (segment: string) => {
    const segLen = segment.length;
    if (currentChunk.length === 0) {
      currentChunk = [segment];
      currentLen = segLen;
      return;
    }

    if (currentLen + 2 + segLen > maxChunkSize) {
      chunks.push(currentChunk.join('\n\n'));
      const available = maxChunkSize - segLen - 2;
      const budget = overlap > 0 && available > 0 ? Math.min(overlap, available) : 0;
      const overlapText = trailingOverlap(currentChunk[currentChunk.length - 1], budget);
      if (overlapText) {
        currentChunk = [overlapText, segment];
        currentLen = overlapText.length + 2 + segLen;
      } else {
        currentChunk = [segment];
        currentLen = segLen;
      }
    } else {
      currentChunk.push(segment);
      currentLen += 2 + segLen;
    }
  };

  for (let para of paragraphs) {
    para = para.trim();
    if (!para) continue;

    while (para.length > maxChunkSize) {
      const slice = para.slice(0, maxChunkSize);
      const splitAt = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('\n'));
      const cut = splitAt > 0 ? splitAt + 1 : maxChunkSize;
      const head = para.slice(0, cut).trim();
      para = para.slice(cut).trim();
      if (head) appendSegment(head);
      if (!para) break;
    }

    if (!para) continue;
    appendSegment(para);
  }

  if (currentChunk.length > 0) {
    chunks.push(currentChunk.join('\n\n'));
  }

  return chunks;
}

/**
 * Split extracted per-page texts into page-aware, section-tracked chunks.
 */
export function chunkPages(
  pageTexts: string[],
  maxChunkSize: number = MAX_CHUNK_CHARS,
  overlap: number = DEFAULT_CHUNK_OVERLAP,
): RawPageChunk[] {
  const chunks: RawPageChunk[] = [];
  let currentSection: string | null = null;

  for (let i = 0; i < pageTexts.length; i++) {
    const text = pageTexts[i] ?? '';
    if (!text.trim()) continue;

    const detected = detectSectionTitle(text);
    if (detected) {
      currentSection = detected;
    }

    for (const chunk of splitAtParagraphs(text, maxChunkSize, overlap)) {
      const stripped = chunk.trim();
      if (stripped) {
        chunks.push({
          page: i + 1,
          text: stripped,
          section: currentSection,
        });
      }
    }
  }

  return chunks;
}
