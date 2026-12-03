import type { Diagnostic } from './types';

const STDERR_LOC_RE = /error:\s+((?:[a-zA-Z]:)?[^:]+):(\d+)(?::(\d+))?:\s+(.+)/;
const STDERR_PLAIN_RE = /^\s*error:\s+(.+)/;
const WARN_BREAK_RE = /^(! |LaTeX Warning:|Package |Overfull|Underfull)/;

export function parseDiagnostics(stderr: string, logContent: string, source = 'wasmtex'): Diagnostic[] {
  const out: Diagnostic[] = [];
  const seen = new Set<string>();
  const add = (d: Diagnostic) => {
    const message = d.message.trim().replace(/\.+$/, '');
    const key = `${d.severity}|${d.line ?? ''}|${message.toLowerCase()}`;
    if (!seen.has(key)) { seen.add(key); out.push({ ...d, message }); }
  };

  for (const line of (stderr || '').split(/\r?\n/)) {
    const m = line.match(STDERR_LOC_RE);
    if (m) {
      add({
        severity: 'error', file: m[1].trim(), line: +m[2],
        column: m[3] ? +m[3] : null, message: m[4].trim(), source,
      });
    } else {
      const plain = line.match(STDERR_PLAIN_RE);
      if (plain) add({ severity: 'error', message: plain[1].trim(), source });
    }
  }

  const lines = (logContent || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('! ')) {
      const msg = line.slice(2).trim().replace(/^LaTeX Error:\s*/, '');
      let lineNo: number | null = null;
      for (let j = i + 1; j < Math.min(i + 8, lines.length); j++) {
        const lm = lines[j].match(/^l\.(\d+)/);
        if (lm) { lineNo = +lm[1]; i = j; break; }
      }
      add({ severity: 'error', message: msg, line: lineNo, source });
    } else if (line.startsWith('LaTeX Warning:') || (line.startsWith('Package') && line.includes('Warning:'))) {
      let msg = line.replace(/^LaTeX Warning:\s*/, '').trim();
      let j = i + 1;
      for (; j < Math.min(i + 5, lines.length); j++) {
        const cont = lines[j];
        if (!cont.trim() || WARN_BREAK_RE.test(cont) || !(/^\s/.test(cont) || cont.startsWith('('))) break;
        msg = `${msg} ${cont.trim()}`;
      }
      i = j - 1;
      const lm = msg.match(/on input line (\d+)/);
      add({ severity: 'warning', message: msg, line: lm ? +lm[1] : null, source });
    } else if (line.startsWith('Overfull') || line.startsWith('Underfull')) {
      const lm = line.match(/(?:at lines? |lines )(\d+)(?:--\d+)?/);
      add({ severity: 'warning', message: line.trim(), line: lm ? +lm[1] : null, source });
    }
  }

  return out;
}
