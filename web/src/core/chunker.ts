export const MAX_CHUNK_CHARS = 1500;
export const DEFAULT_CHUNK_OVERLAP = 200;

export interface RawPageChunk { page: number; text: string; section: string | null; }

const MINOR_WORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'into',
  'of', 'on', 'or', 'the', 'to', 'via', 'vs', 'with',
]);

export function detectSectionTitle(text: string): string | null {
  for (const rawLine of text.trim().split('\n').slice(0, 3)) {
    const line = rawLine.trim();
    if (!line || line.length >= 100 || '.?!;,'.includes(line[line.length - 1])) continue;
    if (/^\d+(?:\.\d+)*\.?\s+[A-Z]/.test(line)) return line;

    const core = line.split(':')[0].trim();
    if (!core) continue;
    const words = core.split(/\s+/);
    const alpha = words.map((w) => w.replace(/[^A-Za-z]/g, '')).filter(Boolean);
    if (!alpha.length) continue;

    if (line === line.toUpperCase() && /[A-Z]/.test(line) && line.length <= 80) {
      if (alpha.length >= 2 || alpha[0].length >= 4) return line;
      continue;
    }

    if (
      core.length <= 60 && words.length <= 7 &&
      /^[A-Z][a-zA-Z0-9\s\-,\(\)]+$/.test(core) &&
      alpha.some((w) => w.length >= 4) &&
      alpha.every((w) => (w[0] >= 'A' && w[0] <= 'Z') || MINOR_WORDS.has(w.toLowerCase()))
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
  if (sp > 0 && sp < tail.length - 1) tail = tail.slice(sp + 1);
  return tail.trim();
}

export function splitAtParagraphs(
  text: string, maxChunkSize = MAX_CHUNK_CHARS, overlap = DEFAULT_CHUNK_OVERLAP,
): string[] {
  const chunks: string[] = [];
  let cur: string[] = [];
  let curLen = 0;

  const pushSeg = (seg: string) => {
    if (!cur.length) { cur = [seg]; curLen = seg.length; return; }
    if (curLen + 2 + seg.length > maxChunkSize) {
      chunks.push(cur.join('\n\n'));
      const avail = maxChunkSize - seg.length - 2;
      const ov = overlap > 0 && avail > 0 ? trailingOverlap(cur[cur.length - 1], Math.min(overlap, avail)) : '';
      cur = ov ? [ov, seg] : [seg];
      curLen = ov ? ov.length + 2 + seg.length : seg.length;
    } else {
      cur.push(seg);
      curLen += 2 + seg.length;
    }
  };

  for (let para of text.split(/\n\s*\n/)) {
    para = para.trim();
    while (para.length > maxChunkSize) {
      const slice = para.slice(0, maxChunkSize);
      const splitAt = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('\n'));
      const cut = splitAt > 0 ? splitAt + 1 : maxChunkSize;
      const head = para.slice(0, cut).trim();
      para = para.slice(cut).trim();
      if (head) pushSeg(head);
    }
    if (para) pushSeg(para);
  }
  if (cur.length) chunks.push(cur.join('\n\n'));
  return chunks;
}

export function chunkPages(
  pageTexts: string[], maxChunkSize = MAX_CHUNK_CHARS, overlap = DEFAULT_CHUNK_OVERLAP,
): RawPageChunk[] {
  const chunks: RawPageChunk[] = [];
  let section: string | null = null;
  for (let i = 0; i < pageTexts.length; i++) {
    const text = pageTexts[i] ?? '';
    if (!text.trim()) continue;
    section = detectSectionTitle(text) ?? section;
    for (const c of splitAtParagraphs(text, maxChunkSize, overlap)) {
      const stripped = c.trim();
      if (stripped) chunks.push({ page: i + 1, text: stripped, section });
    }
  }
  return chunks;
}
