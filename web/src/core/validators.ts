const ENV_TOKEN_RE = /\\(begin|end)\{([^}]+)\}/g;
const VERBATIM_ENV_RE = /\\begin\{verbatim\*?\}[\s\S]*?\\end\{verbatim\*?\}/g;
const VERB_CMD_RE = /\\verb\*?([^\s\n])[\s\S]*?\1/g;
const COMMENT_RE = /(?<!\\)((?:\\\\)*)%[^\n]*/g;

export function hasBalancedEnvironments(latexCode: string): boolean {
  const clean = (latexCode || '')
    .replace(VERBATIM_ENV_RE, '')
    .replace(VERB_CMD_RE, '')
    .replace(COMMENT_RE, '$1');

  const stack: string[] = [];
  for (const [, kind, envName] of clean.matchAll(ENV_TOKEN_RE)) {
    if (kind === 'begin') stack.push(envName);
    else if (stack.pop() !== envName) return false;
  }
  if (stack.length > 0) return false;

  let braces = 0;
  let bs = 0;
  for (const ch of clean) {
    if (ch === '\\') { bs += 1; continue; }
    const escaped = bs % 2 === 1;
    bs = 0;
    if (!escaped) {
      if (ch === '{') braces += 1;
      else if (ch === '}' && --braces < 0) return false;
    }
  }
  return braces === 0;
}

export function stripCodeFences(raw: string): string {
  return (raw || '').trim().replace(/^```(?:latex|tex)?\s*/i, '').replace(/\s*```$/, '').trim();
}
