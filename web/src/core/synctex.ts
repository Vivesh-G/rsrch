export const A4_PAGE_WIDTH = 595.28;
export const A4_PAGE_HEIGHT = 841.89;
const SP_PER_PT = 65781.76;

export interface SyncTexFile {
  id: number;
  path: string;
  name: string;
}

export interface SyncTexBlock {
  type: string;
  fileNumber: number;
  file?: SyncTexFile;
  line: number;
  left: number;
  bottom: number;
  width: number;
  height: number;
  depth: number;
  page: number;
}

export interface SyncTexData {
  version: string;
  unit: number;
  magnification: number;
  offset: { x: number; y: number };
  files: Record<number, SyncTexFile>;
  blocks: SyncTexBlock[];
}

export interface PageDimensions {
  width: number;
  height: number;
}

function compareBlocksBySpecificity(a: SyncTexBlock, b: SyncTexBlock): number {
  const isAHoriz = a.type === 'horizontal' || a.type === 'h' || a.type === 'g';
  const isBHoriz = b.type === 'horizontal' || b.type === 'h' || b.type === 'g';
  if (isAHoriz !== isBHoriz) return isAHoriz ? -1 : 1;

  const areaA = (a.width || 8) * (a.height || 10);
  const areaB = (b.width || 8) * (b.height || 10);
  return areaA - areaB;
}

function chooseBestBlock(candidates: SyncTexBlock[]): SyncTexBlock | null {
  if (candidates.length === 0) return null;
  return [...candidates].sort(compareBlocksBySpecificity)[0];
}

/**
 * Pure TypeScript SyncTeX parser with correct Unit/Magnification scaling,
 * deferred X/Y Offset scaling, and in-content `Input:` registration.
 */
export function parseSyncTex(rawContent: string): SyncTexData {
  const result: SyncTexData = {
    version: '',
    unit: 1,
    magnification: 1000,
    offset: { x: 0, y: 0 },
    files: {},
    blocks: [],
  };

  if (!rawContent || !rawContent.trim()) return result;

  const lines = rawContent.split(/\r?\n/);
  let currentPageNum = 1;
  let inContent = false;
  let rawOffsetX = 0;
  let rawOffsetY = 0;
  let ptPerUnit = 1 / SP_PER_PT;
  const heightStack: number[] = [];

  const recomputeScale = () => {
    ptPerUnit = (result.unit * result.magnification) / (1000 * SP_PER_PT);
    result.offset.x = rawOffsetX * ptPerUnit;
    result.offset.y = rawOffsetY * ptPerUnit;
  };

  const versionPat = /^SyncTeX Version:\s*(\S+)/i;
  const unitPat = /^Unit:\s*([0-9.]+)/i;
  const magPat = /^Magnification:\s*([0-9.]+)/i;
  const xOffsetPat = /^X Offset:\s*(-?[0-9.]+)/i;
  const yOffsetPat = /^Y Offset:\s*(-?[0-9.]+)/i;
  const inputPat = /^Input:\s*([0-9]+)\s*:\s*(.*)/i;

  const openSheetPat = /^\{([0-9]+)/;
  const closeSheetPat = /^\}([0-9]+)/;
  const boxOpenPat =
    /^([[(])([0-9]+),([0-9]+)(?:,[0-9]+)?:(-?[0-9]+),(-?[0-9]+):(-?[0-9]+),(-?[0-9]+),(-?[0-9]+)/;
  const boxClosePat = /^[)\]]/;
  const elemPat =
    /^([a-zA-Z$])([0-9]+),([0-9]+)(?:,[0-9]+)?:(-?[0-9]+),(-?[0-9]+)(?::(-?[0-9]+)(?:,(-?[0-9]+),(-?[0-9]+))?)?/;

  const fileFor = (fileNum: number): SyncTexFile =>
    result.files[fileNum] || {
      id: fileNum,
      path: `file_${fileNum}.tex`,
      name: `file_${fileNum}.tex`,
    };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    // Input: records may appear in headers OR inside Content:
    const inputMatch = line.match(inputPat);
    if (inputMatch) {
      const fileId = Number.parseInt(inputMatch[1], 10);
      const filePath = inputMatch[2].trim() || `input_${fileId}.tex`;
      const fileName = filePath.replace(/^.*[\\/]/, '') || filePath;
      result.files[fileId] = { id: fileId, path: filePath, name: fileName };
      continue;
    }

    if (!inContent) {
      if (line.startsWith('Content:')) {
        inContent = true;
        recomputeScale();
        continue;
      }
      let m = line.match(versionPat);
      if (m) {
        result.version = m[1];
        continue;
      }
      m = line.match(unitPat);
      if (m) {
        const u = Number.parseFloat(m[1]);
        if (Number.isFinite(u) && u > 0) {
          result.unit = u;
          recomputeScale();
        }
        continue;
      }
      m = line.match(magPat);
      if (m) {
        const mag = Number.parseFloat(m[1]);
        if (Number.isFinite(mag) && mag > 0) {
          result.magnification = mag;
          recomputeScale();
        }
        continue;
      }
      m = line.match(xOffsetPat);
      if (m) {
        const ox = Number.parseFloat(m[1]);
        if (Number.isFinite(ox)) {
          rawOffsetX = ox;
          recomputeScale();
        }
        continue;
      }
      m = line.match(yOffsetPat);
      if (m) {
        const oy = Number.parseFloat(m[1]);
        if (Number.isFinite(oy)) {
          rawOffsetY = oy;
          recomputeScale();
        }
        continue;
      }
      continue;
    }

    let m = line.match(openSheetPat);
    if (m) {
      currentPageNum = Number.parseInt(m[1], 10);
      heightStack.length = 0;
      continue;
    }

    if (closeSheetPat.test(line)) {
      heightStack.length = 0;
      continue;
    }

    if (boxClosePat.test(line)) {
      heightStack.pop();
      continue;
    }

    m = line.match(boxOpenPat);
    if (m) {
      const boxType = m[1] === '[' ? 'vertical' : 'horizontal';
      const fileNum = Number.parseInt(m[2], 10);
      const lineNum = Number.parseInt(m[3], 10);
      const left = Number.parseInt(m[4], 10) * ptPerUnit + result.offset.x;
      const bottom = Number.parseInt(m[5], 10) * ptPerUnit + result.offset.y;
      const width = Math.abs(Number.parseInt(m[6], 10) * ptPerUnit);
      const height = Math.abs(Number.parseInt(m[7], 10) * ptPerUnit);
      const depth = Math.abs(Number.parseInt(m[8], 10) * ptPerUnit);

      heightStack.push(height);
      if (lineNum > 0) {
        result.blocks.push({
          type: boxType,
          fileNumber: fileNum,
          file: fileFor(fileNum),
          line: lineNum,
          left,
          bottom,
          width,
          height,
          depth,
          page: currentPageNum,
        });
      }
      continue;
    }

    m = line.match(elemPat);
    if (m) {
      const typeChar = m[1];
      const fileNum = Number.parseInt(m[2], 10);
      const lineNum = Number.parseInt(m[3], 10);
      const left = Number.parseInt(m[4], 10) * ptPerUnit + result.offset.x;
      const bottom = Number.parseInt(m[5], 10) * ptPerUnit + result.offset.y;
      const width = m[6] !== undefined ? Math.abs(Number.parseInt(m[6], 10) * ptPerUnit) : 0;
      const inheritedHeight = heightStack.length > 0 ? heightStack[heightStack.length - 1] : 12;
      const height =
        m[7] !== undefined ? Math.abs(Number.parseInt(m[7], 10) * ptPerUnit) : inheritedHeight;
      const depth = m[8] !== undefined ? Math.abs(Number.parseInt(m[8], 10) * ptPerUnit) : 0;

      if (lineNum > 0) {
        result.blocks.push({
          type: typeChar,
          fileNumber: fileNum,
          file: fileFor(fileNum),
          line: lineNum,
          left,
          bottom,
          width,
          height,
          depth,
          page: currentPageNum,
        });
      }
    }
  }

  return result;
}

export function forwardSync(
  data: SyncTexData,
  line: number,
  targetFileName?: string,
): { page: number; x: number; y: number; width: number; height: number } | null {
  if (!data || data.blocks.length === 0) return null;

  let candidates = data.blocks;
  if (targetFileName) {
    const cleanTarget = targetFileName.replace(/^.*[\\/]/, '').toLowerCase();
    const fileMatches = candidates.filter((b) => {
      const fname = (b.file?.name || '').toLowerCase();
      return fname === cleanTarget || fname.endsWith(cleanTarget);
    });
    if (fileMatches.length > 0) candidates = fileMatches;
  }

  const exactMatches = candidates.filter((b) => b.line === line);
  let best = chooseBestBlock(exactMatches);

  if (!best) {
    let minDiff = Number.POSITIVE_INFINITY;
    const closest: SyncTexBlock[] = [];
    for (const b of candidates) {
      const diff = Math.abs(b.line - line);
      if (diff <= 5) {
        if (diff < minDiff) {
          minDiff = diff;
          closest.length = 0;
          closest.push(b);
        } else if (diff === minDiff) {
          closest.push(b);
        }
      }
    }
    best = chooseBestBlock(closest);
  }

  if (!best) return null;

  const h = Math.max(best.height + best.depth, 10);
  return {
    page: best.page,
    x: best.left,
    y: best.bottom - best.height,
    width: Math.max(best.width, 40),
    height: h,
  };
}

export function inverseSync(
  data: SyncTexData,
  page: number,
  clickXNorm: number,
  clickYNorm: number,
  pageDims: PageDimensions = { width: A4_PAGE_WIDTH, height: A4_PAGE_HEIGHT },
): { file: string; line: number } | null {
  if (!data || data.blocks.length === 0) return null;

  const pageBlocks = data.blocks.filter((b) => b.page === page);
  if (pageBlocks.length === 0) return null;

  const pdfX = clickXNorm * pageDims.width;
  const pdfY = clickYNorm * pageDims.height;

  let bestBlock: SyncTexBlock | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const b of pageBlocks) {
    const top = b.bottom - b.height;
    const bottom = b.bottom + b.depth;
    const right = b.left + Math.max(b.width, 10);

    const dx = pdfX < b.left ? b.left - pdfX : pdfX > right ? pdfX - right : 0;
    const dy = pdfY < top ? top - pdfY : pdfY > bottom ? pdfY - bottom : 0;

    let dist = Math.hypot(dx, dy);
    if (b.type === 'horizontal' || b.type === 'h' || b.type === 'g') {
      dist *= 0.85;
    }
    const areaPenalty = Math.min(((b.width || 10) * (b.height || 10)) / 50000, 5);
    const score = dist + areaPenalty;

    if (score < bestScore) {
      bestScore = score;
      bestBlock = b;
    }
  }

  if (!bestBlock) return null;
  return {
    file: bestBlock.file?.name || `file_${bestBlock.fileNumber}.tex`,
    line: bestBlock.line,
  };
}
