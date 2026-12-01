const ENV_TOKEN_RE = /\\(begin|end)\{([^}]+)\}/g;
const VERBATIM_ENV_RE = /\\begin\{verbatim\*?\}[\s\S]*?\\end\{verbatim\*?\}/g;
const VERB_CMD_RE = /\\verb\*?([^\s\n])[\s\S]*?\1/g;
const COMMENT_RE = /(?<!\\)((?:\\\\)*)%[^\n]*/g;

/**
 * Verify that LaTeX environments (`\begin{...}` / `\end{...}`) and curly braces
 * `{ }` are balanced, ignoring `verbatim`/`\verb`, `%` comments (even backslash
 * count), and escaped braces (`\{`/`\}`).
 */
export function hasBalancedEnvironments(latexCode: string): boolean {
  let text = latexCode || '';
  text = text.replace(VERBATIM_ENV_RE, '');
  text = text.replace(VERB_CMD_RE, '');
  const uncommented = text.replace(COMMENT_RE, '$1');

  const stack: string[] = [];
  for (const match of uncommented.matchAll(ENV_TOKEN_RE)) {
    const kind = match[1];
    const envName = match[2];
    if (kind === 'begin') {
      stack.push(envName);
    } else if (stack.length === 0 || stack.pop() !== envName) {
      return false;
    }
  }
  if (stack.length > 0) return false;

  let braceCount = 0;
  let backslashes = 0;
  for (let i = 0; i < uncommented.length; i++) {
    const ch = uncommented[i];
    if (ch === '\\') {
      backslashes += 1;
      continue;
    }
    const escaped = backslashes % 2 === 1;
    backslashes = 0;
    if (!escaped) {
      if (ch === '{') {
        braceCount += 1;
      } else if (ch === '}') {
        braceCount -= 1;
        if (braceCount < 0) return false;
      }
    }
  }

  return braceCount === 0;
}

/**
 * Strip markdown code fences (```latex ... ```) returned by LLMs.
 */
export function stripCodeFences(raw: string): string {
  let code = (raw || '').trim();
  for (const prefix of ['```latex', '```tex', '```']) {
    if (code.startsWith(prefix)) {
      code = code.slice(prefix.length).trim();
      break;
    }
  }
  if (code.endsWith('```')) {
    code = code.slice(0, -3).trim();
  }
  return code;
}
