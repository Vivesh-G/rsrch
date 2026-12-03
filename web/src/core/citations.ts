const CITATION_BODY =
  '\\[p{1,2}s?\\.\\s*\\d+(?:\\s*[-\\u2013]\\s*\\d+)?(?:\\s*,\\s*(?:p{1,2}s?\\.\\s*)?\\d+(?:\\s*[-\\u2013]\\s*\\d+)?)*\\]';
const LATEX_CMD_BEFORE_RE = /\\[a-zA-Z]+\*?(?:\[[^\]]*\])*$/;

export const createPageCitationRegex = (): RegExp => new RegExp(CITATION_BODY, 'g');

export function stripPageCitations(text: string): string {
  if (!text) return '';
  return text.replace(new RegExp(`[ \\t]*${CITATION_BODY}`, 'g'), (match, offset: number) => {
    if (text[offset + match.length] === '{') return match;
    const bracketIdx = text.indexOf('[', offset);
    if (bracketIdx > 0 && LATEX_CMD_BEFORE_RE.test(text.slice(0, bracketIdx))) return match;
    return '';
  });
}

export function extractPageCitations(text: string): number[] {
  if (!text) return [];
  const pages = new Set<number>();
  for (const match of text.matchAll(createPageCitationRegex())) {
    for (const part of match[0].slice(1, -1).split(',')) {
      const nums = (part.match(/\d+/g) ?? []).map((n) => Number.parseInt(n, 10));
      if (nums.length === 2 && /\d\s*[-\u2013]\s*\d/.test(part)) {
        const [lo, hi] = [Math.min(nums[0], nums[1]), Math.max(nums[0], nums[1])];
        if (lo > 0 && hi <= lo + 500) {
          for (let p = lo; p <= hi; p++) pages.add(p);
          continue;
        }
      }
      for (const n of nums) if (n > 0) pages.add(n);
    }
  }
  return Array.from(pages).sort((a, b) => a - b);
}
