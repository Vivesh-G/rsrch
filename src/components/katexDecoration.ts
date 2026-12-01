import { EditorView, Decoration, WidgetType } from '@codemirror/view';
import type { DecorationSet } from '@codemirror/view';
import { EditorState, RangeSetBuilder, StateField } from '@codemirror/state';
import katex from 'katex';
import 'katex/dist/katex.min.css';

class KaTeXWidget extends WidgetType {
  math: string;
  displayMode: boolean;
  constructor(math: string, displayMode: boolean) {
    super();
    this.math = math;
    this.displayMode = displayMode;
  }
  
  eq(other: KaTeXWidget) {
    return this.math === other.math && this.displayMode === other.displayMode;
  }
  
  toDOM() {
    const el = document.createElement('span');
    el.className = 'cm-katex-widget';
    el.style.cursor = 'text';
    el.style.color = 'var(--text-primary)';
    
    if (this.displayMode) {
      el.style.display = 'inline-block';
      el.style.textAlign = 'center';
      el.style.margin = '0.5em 0';
      el.style.padding = '8px';
      el.style.background = 'var(--surface-subtle)';
      el.style.borderRadius = '4px';
    } else {
      el.style.display = 'inline-block';
      el.style.padding = '0 2px';
      el.style.color = 'var(--accent)';
    }
    
    try {
      katex.render(this.math, el, {
        displayMode: this.displayMode,
        throwOnError: true
      });
    } catch (e: any) {
      el.textContent = this.math + " (Error: " + (e.message || String(e)) + ")";
      el.style.color = '#ef4444';
      el.style.fontSize = '12px';
    }
    return el;
  }
}

interface MathSpan {
  from: number;
  to: number;
  math: string;
  display: boolean;
}

interface KaTeXFieldState {
  spans: MathSpan[];
  touchedKey: string;
  decorations: DecorationSet;
}

function isEscaped(text: string, idx: number): boolean {
  let bs = 0;
  for (let j = idx - 1; j >= 0 && text[j] === '\\'; j--) {
    bs++;
  }
  return bs % 2 === 1;
}

function findMathSpans(text: string): MathSpan[] {
  const spans: MathSpan[] = [];
  const n = text.length;
  let i = 0;

  while (i < n) {
    const ch = text[i];

    // Skip % comments (respecting \% vs \\%)
    if (ch === '%' && !isEscaped(text, i)) {
      const nl = text.indexOf('\n', i + 1);
      i = nl === -1 ? n : nl + 1;
      continue;
    }

    if (ch === '\\' && !isEscaped(text, i)) {
      // Skip \begin{verbatim}...\end{verbatim} and \begin{verbatim*}...\end{verbatim*}
      if (text.startsWith('\\begin{verbatim}', i) || text.startsWith('\\begin{verbatim*}', i)) {
        const isStar = text.startsWith('\\begin{verbatim*}', i);
        const endTag = isStar ? '\\end{verbatim*}' : '\\end{verbatim}';
        const endIdx = text.indexOf(endTag, i + (isStar ? 17 : 16));
        i = endIdx === -1 ? n : endIdx + endTag.length;
        continue;
      }

      // Skip \verb<delim>...<delim> and \verb*<delim>...<delim>
      if (text.startsWith('\\verb', i)) {
        const afterVerb = i + 5;
        const nextCh = text[afterVerb];
        if (nextCh && !/[a-zA-Z]/.test(nextCh)) {
          const delimIdx = nextCh === '*' ? afterVerb + 1 : afterVerb;
          const delim = text[delimIdx];
          if (delim && delim !== '\n' && delim !== '\r') {
            const closeIdx = text.indexOf(delim, delimIdx + 1);
            const nlIdx = text.indexOf('\n', delimIdx + 1);
            if (closeIdx !== -1 && (nlIdx === -1 || closeIdx < nlIdx)) {
              i = closeIdx + 1;
              continue;
            }
            i = nlIdx === -1 ? n : nlIdx + 1;
            continue;
          }
        }
      }

      // Display math: \[ ... \]
      if (text[i + 1] === '[') {
        let j = i + 2;
        let found = -1;
        while (j < n - 1) {
          if (text[j] === '\\' && text[j + 1] === ']' && !isEscaped(text, j)) {
            found = j;
            break;
          }
          j++;
        }
        if (found !== -1) {
          const math = text.slice(i + 2, found);
          if (math.trim().length > 0) {
            spans.push({ from: i, to: found + 2, math, display: true });
          }
          i = found + 2;
          continue;
        }
      }

      // Inline math: \( ... \)
      if (text[i + 1] === '(') {
        let j = i + 2;
        let found = -1;
        while (j < n - 1) {
          if (text[j] === '\n' && text[j + 1] === '\n') break;
          if (text[j] === '\\' && text[j + 1] === ')' && !isEscaped(text, j)) {
            found = j;
            break;
          }
          j++;
        }
        if (found !== -1) {
          const math = text.slice(i + 2, found);
          if (math.length > 0) {
            spans.push({ from: i, to: found + 2, math, display: false });
          }
          i = found + 2;
          continue;
        }
      }
    }

    // Dollar math: $$ ... $$ or $ ... $
    if (ch === '$' && !isEscaped(text, i)) {
      if (text[i + 1] === '$') {
        let j = i + 2;
        let found = -1;
        while (j < n - 1) {
          if (text[j] === '$' && text[j + 1] === '$' && !isEscaped(text, j)) {
            found = j;
            break;
          }
          j++;
        }
        if (found !== -1) {
          const math = text.slice(i + 2, found);
          if (math.trim().length > 0) {
            spans.push({ from: i, to: found + 2, math, display: true });
          }
          i = found + 2;
          continue;
        }
        i += 2;
        continue;
      } else {
        let j = i + 1;
        let found = -1;
        while (j < n) {
          if (text[j] === '\n') break;
          if (text[j] === '$' && !isEscaped(text, j)) {
            found = j;
            break;
          }
          j++;
        }
        if (found !== -1 && found > i + 1) {
          const math = text.slice(i + 1, found);
          spans.push({ from: i, to: found + 1, math, display: false });
          i = found + 1;
          continue;
        }
      }
    }

    i++;
  }

  return spans;
}

function getTouchedKey(state: EditorState, spans: MathSpan[]): string {
  const ranges = state.selection.ranges;
  let key = '';
  for (let idx = 0; idx < spans.length; idx++) {
    const m = spans[idx];
    for (let r = 0; r < ranges.length; r++) {
      const sel = ranges[r];
      if (sel.from <= m.to && sel.to >= m.from) {
        key += idx + ',';
        break;
      }
    }
  }
  return key;
}

function buildDecorationsFromSpans(state: EditorState, spans: MathSpan[]): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const ranges = state.selection.ranges;

  for (const m of spans) {
    const isCursorInside = ranges.some((sel) => sel.from <= m.to && sel.to >= m.from);

    if (isCursorInside) {
      if (m.display) {
        // Show widget below the block as a preview
        builder.add(
          m.to,
          m.to,
          Decoration.widget({
            widget: new KaTeXWidget(m.math, m.display),
            side: 1,
            block: true
          })
        );
      }
      // For inline math, don't show a preview while editing to avoid visual clutter
    } else {
      // Replace the text with the rendered math
      builder.add(
        m.from,
        m.to,
        Decoration.replace({
          widget: new KaTeXWidget(m.math, m.display)
        })
      );
    }
  }

  return builder.finish();
}

export const katexPlugin = StateField.define<KaTeXFieldState>({
  create(state) {
    const spans = findMathSpans(state.doc.toString());
    const touchedKey = getTouchedKey(state, spans);
    return {
      spans,
      touchedKey,
      decorations: buildDecorationsFromSpans(state, spans),
    };
  },
  update(prev, tr) {
    if (tr.docChanged) {
      const spans = findMathSpans(tr.state.doc.toString());
      const touchedKey = getTouchedKey(tr.state, spans);
      return {
        spans,
        touchedKey,
        decorations: buildDecorationsFromSpans(tr.state, spans),
      };
    }
    if (tr.selection) {
      const touchedKey = getTouchedKey(tr.state, prev.spans);
      if (touchedKey === prev.touchedKey) {
        return prev;
      }
      return {
        spans: prev.spans,
        touchedKey,
        decorations: buildDecorationsFromSpans(tr.state, prev.spans),
      };
    }
    return prev;
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.decorations),
});
