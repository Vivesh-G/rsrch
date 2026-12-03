import { EditorState, RangeSetBuilder, StateField } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import katex from 'katex';
import 'katex/dist/katex.min.css';

class KaTeXWidget extends WidgetType {
  constructor(readonly math: string, readonly displayMode: boolean) { super(); }
  eq(other: KaTeXWidget) { return this.math === other.math && this.displayMode === other.displayMode; }
  toDOM() {
    const el = document.createElement('span');
    el.className = `cm-katex-widget ${this.displayMode ? 'is-display' : 'is-inline'}`;
    try {
      katex.render(this.math, el, { displayMode: this.displayMode, throwOnError: true });
    } catch (e) {
      el.textContent = `${this.math} (Error: ${e instanceof Error ? e.message : String(e)})`;
      el.classList.add('is-error');
    }
    return el;
  }
}

interface MathSpan { from: number; to: number; math: string; display: boolean; }
interface KaTeXFieldState { spans: MathSpan[]; touchedKey: string; decorations: DecorationSet; }

function isEscaped(text: string, idx: number): boolean {
  let bs = 0;
  for (let j = idx - 1; j >= 0 && text[j] === '\\'; j--) bs++;
  return bs % 2 === 1;
}

function scanClose(text: string, start: number, close: string, stopAt?: string): number {
  for (let j = start; j <= text.length - close.length; j++) {
    if (stopAt && text.startsWith(stopAt, j)) return -1;
    if (text.startsWith(close, j) && !isEscaped(text, j)) return j;
  }
  return -1;
}

function findMathSpans(text: string): MathSpan[] {
  const spans: MathSpan[] = [];
  const n = text.length;
  for (let i = 0; i < n;) {
    const ch = text[i];
    if (ch === '%' && !isEscaped(text, i)) {
      const nl = text.indexOf('\n', i + 1);
      i = nl === -1 ? n : nl + 1;
      continue;
    }
    if (ch === '\\' && !isEscaped(text, i)) {
      if (text.startsWith('\\begin{verbatim}', i) || text.startsWith('\\begin{verbatim*}', i)) {
        const star = text[i + 15] === '*';
        const endTag = star ? '\\end{verbatim*}' : '\\end{verbatim}';
        const endIdx = text.indexOf(endTag, i + (star ? 17 : 16));
        i = endIdx === -1 ? n : endIdx + endTag.length;
        continue;
      }
      if (text.startsWith('\\verb', i) && text[i + 5] && !/[a-zA-Z]/.test(text[i + 5])) {
        const delimIdx = text[i + 5] === '*' ? i + 6 : i + 5;
        const delim = text[delimIdx];
        if (delim && delim !== '\n' && delim !== '\r') {
          const closeIdx = text.indexOf(delim, delimIdx + 1);
          const nlIdx = text.indexOf('\n', delimIdx + 1);
          i = closeIdx !== -1 && (nlIdx === -1 || closeIdx < nlIdx) ? closeIdx + 1 : (nlIdx === -1 ? n : nlIdx + 1);
          continue;
        }
      }
      const next = text[i + 1];
      if (next === '[' || next === '(') {
        const display = next === '[';
        const found = scanClose(text, i + 2, display ? '\\]' : '\\)', display ? undefined : '\n\n');
        if (found !== -1) {
          const math = text.slice(i + 2, found);
          if (display ? math.trim() : math) spans.push({ from: i, to: found + 2, math, display });
          i = found + 2;
          continue;
        }
      }
    }
    if (ch === '$' && !isEscaped(text, i)) {
      const display = text[i + 1] === '$';
      const len = display ? 2 : 1;
      const found = scanClose(text, i + len, display ? '$$' : '$', display ? undefined : '\n');
      if (found !== -1 && found > i + len) {
        const math = text.slice(i + len, found);
        if (!display || math.trim()) spans.push({ from: i, to: found + len, math, display });
        i = found + len;
        continue;
      }
      if (display) { i += 2; continue; }
    }
    i++;
  }
  return spans;
}

const getTouchedKey = (state: EditorState, spans: MathSpan[]) =>
  spans.reduce((acc, m, idx) =>
    state.selection.ranges.some((r) => r.from <= m.to && r.to >= m.from) ? `${acc}${idx},` : acc, '');

function buildDecorations(state: EditorState, spans: MathSpan[]): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  for (const m of spans) {
    const inside = state.selection.ranges.some((r) => r.from <= m.to && r.to >= m.from);
    if (inside) {
      if (m.display) builder.add(m.to, m.to, Decoration.widget({ widget: new KaTeXWidget(m.math, true), side: 1, block: true }));
    } else {
      builder.add(m.from, m.to, Decoration.replace({ widget: new KaTeXWidget(m.math, m.display) }));
    }
  }
  return builder.finish();
}

export const katexPlugin = StateField.define<KaTeXFieldState>({
  create(state) {
    const spans = findMathSpans(state.doc.toString());
    return { spans, touchedKey: getTouchedKey(state, spans), decorations: buildDecorations(state, spans) };
  },
  update(prev, tr) {
    if (tr.docChanged) {
      const spans = findMathSpans(tr.state.doc.toString());
      return { spans, touchedKey: getTouchedKey(tr.state, spans), decorations: buildDecorations(tr.state, spans) };
    }
    if (tr.selection) {
      const touchedKey = getTouchedKey(tr.state, prev.spans);
      return touchedKey === prev.touchedKey ? prev : { spans: prev.spans, touchedKey, decorations: buildDecorations(tr.state, prev.spans) };
    }
    return prev;
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.decorations),
});
