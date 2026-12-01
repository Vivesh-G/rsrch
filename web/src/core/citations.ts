const CITATION_BODY =
  '\\[p{1,2}s?\\.\\s*\\d+(?:\\s*[-\\u2013]\\s*\\d+)?(?:\\s*,\\s*(?:p{1,2}s?\\.\\s*)?\\d+(?:\\s*[-\\u2013]\\s*\\d+)?)*\\]';

const LATEX_CMD_BEFORE_RE = /\\[a-zA-Z]+\*?(?:\[[^\]]*\])*$/;

export function createPageCitationRegex(): RegExp {
  return new RegExp(CITATION_BODY, 'g');
}

/**
 * Remove [p. N] / [p. N, p. M] / [pp. N-M] markers from generated text while
 * preserving LaTeX optional arguments such as `\cite[p. 12]{key}`.
 */
export function stripPageCitations(text: string): string {
  if (!text) return '';
  const re = new RegExp(`[ \\t]*${CITATION_BODY}`, 'g');
  return text.replace(re, (match, offset: number) => {
    const end = offset + match.length;
    if (end < text.length && text[end] === '{') {
      return match;
    }
    const bracketIdx = text.indexOf('[', offset);
    if (bracketIdx > 0 && LATEX_CMD_BEFORE_RE.test(text.slice(0, bracketIdx))) {
      return match;
    }
    return '';
  });
}

/**
 * Extract every positive page number inside [p. ...] markers, expanding ranges.
 */
export function extractPageCitations(text: string): number[] {
  if (!text) return [];
  const pages = new Set<number>();
  const re = createPageCitationRegex();

  for (const match of text.matchAll(re)) {
    const inner = match[0].slice(1, -1);
    for (const part of inner.split(',')) {
      const nums = (part.match(/\d+/g) ?? []).map((n) => Number.parseInt(n, 10));
      if (nums.length === 2 && /\d\s*[-\u2013]\s*\d/.test(part)) {
        const lo = Math.min(nums[0], nums[1]);
        const hi = Math.max(nums[0], nums[1]);
        if (lo > 0 && hi <= lo + 500) {
          for (let p = lo; p <= hi; p++) pages.add(p);
          continue;
        }
      }
      for (const n of nums) {
        if (n > 0) pages.add(n);
      }
    }
  }

  return Array.from(pages).sort((a, b) => a - b);
}
