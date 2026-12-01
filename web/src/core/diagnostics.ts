import type { Diagnostic } from './types';

/**
 * Parse TeX / pdfLaTeX / Tectonic stderr & log output into structured diagnostics.
 */
export function parseDiagnostics(
  stderr: string,
  logContent: string,
  source: string = 'wasmtex',
): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const seen = new Set<string>();

  const addDiag = (diag: Diagnostic) => {
    const cleanMsg = diag.message.trim().replace(/\.+$/, '');
    const key = `${diag.severity}|${diag.line ?? ''}|${cleanMsg.toLowerCase()}`;
    if (!seen.has(key)) {
      seen.add(key);
      diagnostics.push({ ...diag, message: cleanMsg });
    }
  };

  // 1. Parse stderr errors (line-numbered and line-less)
  const stderrPattern = /error:\s+((?:[a-zA-Z]:)?[^:]+):(\d+)(?::(\d+))?:\s+(.+)/;
  const stderrPlainPattern = /^\s*error:\s+(.+)/;

  for (const line of (stderr || '').split(/\r?\n/)) {
    const m = line.match(stderrPattern);
    if (m) {
      addDiag({
        severity: 'error',
        file: m[1].trim(),
        line: Number.parseInt(m[2], 10),
        column: m[3] ? Number.parseInt(m[3], 10) : null,
        message: m[4].trim(),
        source,
      });
      continue;
    }
    const plain = line.match(stderrPlainPattern);
    if (plain) {
      addDiag({
        severity: 'error',
        message: plain[1].trim(),
        source,
      });
    }
  }

  // 2. Parse standard TeX/LaTeX log
  const lines = (logContent || '').split(/\r?\n/);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    if (line.startsWith('! ')) {
      let msg = line.slice(2).trim();
      if (msg.startsWith('LaTeX Error:')) {
        msg = msg.slice(12).trim();
      }
      let lineNo: number | null = null;
      let j = i + 1;
      while (j < Math.min(i + 8, lines.length)) {
        const lm = lines[j].match(/^l\.(\d+)/);
        if (lm) {
          lineNo = Number.parseInt(lm[1], 10);
          break;
        }
        j += 1;
      }
      addDiag({ severity: 'error', message: msg, line: lineNo, source });
      if (lineNo !== null) i = j;
    } else if (
      line.startsWith('LaTeX Warning:') ||
      (line.startsWith('Package') && line.includes('Warning:'))
    ) {
      let msg = line.startsWith('LaTeX Warning:') ? line.slice(14).trim() : line.trim();
      let j = i + 1;
      while (j < Math.min(i + 5, lines.length)) {
        const cont = lines[j];
        if (!cont.trim()) break;
        if (
          cont.startsWith('! ') ||
          cont.startsWith('LaTeX Warning:') ||
          cont.startsWith('Package ') ||
          cont.startsWith('Overfull') ||
          cont.startsWith('Underfull')
        ) {
          break;
        }
        if (/^\s/.test(cont) || cont.startsWith('(')) {
          msg = `${msg} ${cont.trim()}`;
          j += 1;
        } else {
          break;
        }
      }
      i = j - 1;
      const lm = msg.match(/on input line (\d+)/);
      addDiag({
        severity: 'warning',
        message: msg,
        line: lm ? Number.parseInt(lm[1], 10) : null,
        source,
      });
    } else if (line.startsWith('Overfull') || line.startsWith('Underfull')) {
      const lm = line.match(/(?:at lines? |lines )(\d+)(?:--\d+)?/);
      addDiag({
        severity: 'warning',
        message: line.trim(),
        line: lm ? Number.parseInt(lm[1], 10) : null,
        source,
      });
    }

    i += 1;
  }

  return diagnostics;
}
