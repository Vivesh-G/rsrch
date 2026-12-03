export const A4_PAGE_WIDTH = 595.28;
export const A4_PAGE_HEIGHT = 841.89;
const SP_PER_PT = 65781.76;

export interface SyncTexFile { id: number; path: string; name: string; }
export interface SyncTexBlock {
  type: string; fileNumber: number; file?: SyncTexFile; line: number;
  left: number; bottom: number; width: number; height: number; depth: number; page: number;
}
export interface SyncTexData {
  version: string; unit: number; magnification: number;
  offset: { x: number; y: number }; files: Record<number, SyncTexFile>; blocks: SyncTexBlock[];
}
export interface PageDimensions { width: number; height: number; }

const isHoriz = (b: SyncTexBlock) => b.type === 'horizontal' || b.type === 'h' || b.type === 'g';

function chooseBestBlock(candidates: SyncTexBlock[]): SyncTexBlock | null {
  if (!candidates.length) return null;
  return [...candidates].sort((a, b) => {
    const ah = isHoriz(a), bh = isHoriz(b);
    if (ah !== bh) return ah ? -1 : 1;
    return (a.width || 8) * (a.height || 10) - (b.width || 8) * (b.height || 10);
  })[0];
}

const INPUT_RE = /^Input:\s*(\d+)\s*:\s*(.*)/i;
const BOX_OPEN_RE = /^([[(])(\d+),(\d+)(?:,\d+)?:(-?\d+),(-?\d+):(-?\d+),(-?\d+),(-?\d+)/;
const ELEM_RE = /^([a-zA-Z$])(\d+),(\d+)(?:,\d+)?:(-?\d+),(-?\d+)(?::(-?\d+)(?:,(-?\d+),(-?\d+))?)?/;

export function parseSyncTex(rawContent: string): SyncTexData {
  const result: SyncTexData = {
    version: '', unit: 1, magnification: 1000, offset: { x: 0, y: 0 }, files: {}, blocks: [],
  };
  if (!rawContent?.trim()) return result;

  let page = 1, inContent = false, rawOx = 0, rawOy = 0, ptPerUnit = 1 / SP_PER_PT;
  const heightStack: number[] = [];
  const rescale = () => {
    ptPerUnit = (result.unit * result.magnification) / (1000 * SP_PER_PT);
    result.offset.x = rawOx * ptPerUnit;
    result.offset.y = rawOy * ptPerUnit;
  };
  const fileFor = (id: number): SyncTexFile =>
    result.files[id] ?? { id, path: `file_${id}.tex`, name: `file_${id}.tex` };

  for (const rawLine of rawContent.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const inp = line.match(INPUT_RE);
    if (inp) {
      const id = +inp[1], path = inp[2].trim() || `input_${id}.tex`;
      result.files[id] = { id, path, name: path.replace(/^.*[\\/]/, '') || path };
      continue;
    }

    if (!inContent) {
      if (line.startsWith('Content:')) { inContent = true; rescale(); continue; }
      const kv = line.match(/^(SyncTeX Version|Unit|Magnification|X Offset|Y Offset):\s*(\S+)/i);
      if (!kv) continue;
      const key = kv[1].toLowerCase(), val = Number.parseFloat(kv[2]);
      if (key === 'synctex version') result.version = kv[2];
      else if (key === 'unit' && val > 0) { result.unit = val; rescale(); }
      else if (key === 'magnification' && val > 0) { result.magnification = val; rescale(); }
      else if (key === 'x offset' && Number.isFinite(val)) { rawOx = val; rescale(); }
      else if (key === 'y offset' && Number.isFinite(val)) { rawOy = val; rescale(); }
      continue;
    }

    if (line[0] === '{') { page = Number.parseInt(line.slice(1), 10) || page; heightStack.length = 0; continue; }
    if (line[0] === '}') { heightStack.length = 0; continue; }
    if (line[0] === ')' || line[0] === ']') { heightStack.pop(); continue; }

    const box = line.match(BOX_OPEN_RE);
    if (box) {
      const fileNum = +box[2], lineNum = +box[3];
      const height = Math.abs(+box[7] * ptPerUnit);
      heightStack.push(height);
      if (lineNum > 0) {
        result.blocks.push({
          type: box[1] === '[' ? 'vertical' : 'horizontal', fileNumber: fileNum, file: fileFor(fileNum),
          line: lineNum, left: +box[4] * ptPerUnit + result.offset.x, bottom: +box[5] * ptPerUnit + result.offset.y,
          width: Math.abs(+box[6] * ptPerUnit), height, depth: Math.abs(+box[8] * ptPerUnit), page,
        });
      }
      continue;
    }

    const el = line.match(ELEM_RE);
    if (el && +el[3] > 0) {
      const fileNum = +el[2];
      result.blocks.push({
        type: el[1], fileNumber: fileNum, file: fileFor(fileNum), line: +el[3],
        left: +el[4] * ptPerUnit + result.offset.x, bottom: +el[5] * ptPerUnit + result.offset.y,
        width: el[6] !== undefined ? Math.abs(+el[6] * ptPerUnit) : 0,
        height: el[7] !== undefined ? Math.abs(+el[7] * ptPerUnit) : (heightStack[heightStack.length - 1] ?? 12),
        depth: el[8] !== undefined ? Math.abs(+el[8] * ptPerUnit) : 0, page,
      });
    }
  }
  return result;
}

export function forwardSync(
  data: SyncTexData, line: number, targetFileName?: string,
): { page: number; x: number; y: number; width: number; height: number } | null {
  if (!data?.blocks.length) return null;
  let candidates = data.blocks;
  if (targetFileName) {
    const clean = targetFileName.replace(/^.*[\\/]/, '').toLowerCase();
    const matched = candidates.filter((b) => {
      const f = (b.file?.name || '').toLowerCase();
      return f === clean || f.endsWith(clean);
    });
    if (matched.length) candidates = matched;
  }

  let best = chooseBestBlock(candidates.filter((b) => b.line === line));
  if (!best) {
    let minDiff = Infinity;
    let closest: SyncTexBlock[] = [];
    for (const b of candidates) {
      const diff = Math.abs(b.line - line);
      if (diff <= 5 && diff <= minDiff) {
        if (diff < minDiff) { minDiff = diff; closest = [b]; }
        else closest.push(b);
      }
    }
    best = chooseBestBlock(closest);
  }
  if (!best) return null;
  return {
    page: best.page, x: best.left, y: best.bottom - best.height,
    width: Math.max(best.width, 40), height: Math.max(best.height + best.depth, 10),
  };
}

export function inverseSync(
  data: SyncTexData, page: number, clickXNorm: number, clickYNorm: number,
  pageDims: PageDimensions = { width: A4_PAGE_WIDTH, height: A4_PAGE_HEIGHT },
): { file: string; line: number } | null {
  if (!data?.blocks.length) return null;
  const pdfX = clickXNorm * pageDims.width;
  const pdfY = clickYNorm * pageDims.height;

  let bestBlock: SyncTexBlock | null = null;
  let bestScore = Infinity;
  for (const b of data.blocks) {
    if (b.page !== page) continue;
    const dx = pdfX < b.left ? b.left - pdfX : pdfX > b.left + Math.max(b.width, 10) ? pdfX - (b.left + Math.max(b.width, 10)) : 0;
    const dy = pdfY < b.bottom - b.height ? b.bottom - b.height - pdfY : pdfY > b.bottom + b.depth ? pdfY - (b.bottom + b.depth) : 0;
    const dist = Math.hypot(dx, dy) * (isHoriz(b) ? 0.85 : 1);
    const score = dist + Math.min(((b.width || 10) * (b.height || 10)) / 50000, 5);
    if (score < bestScore) { bestScore = score; bestBlock = b; }
  }
  return bestBlock ? { file: bestBlock.file?.name || `file_${bestBlock.fileNumber}.tex`, line: bestBlock.line } : null;
}
