import { autocompletion, type CompletionContext } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { StreamLanguage, syntaxHighlighting, defaultHighlightStyle } from '@codemirror/language';
import { stex } from '@codemirror/legacy-modes/mode/stex';
import { Compartment, EditorState } from '@codemirror/state';
import {
  EditorView,
  highlightActiveLine,
  keymap,
  lineNumbers,
  placeholder as cmPlaceholder,
} from '@codemirror/view';
import { createEffect, createSignal, onCleanup, onMount, Show } from 'solid-js';
import { forwardSync, parseSyncTex } from '../core/synctex';
import type { Diagnostic } from '../core/types';
import { getDriver, layoutStore, notesStore, settingsStore } from '../stores';
import { emitAppEvent, onAppEvent } from './events';
import { katexPlugin } from './katexDecoration';
import { latexCompletions } from './latexAutocomplete';

interface BibEntry {
  key: string;
  title?: string;
  author?: string;
}

function extractBibField(block: string, field: string): string | undefined {
  const re = new RegExp(`\\b${field}\\s*=\\s*`, 'i');
  const m = block.match(re);
  if (!m || m.index === undefined) return undefined;
  let i = m.index + m[0].length;
  const delim = block[i];
  if (delim === '{') {
    let depth = 0;
    const start = i + 1;
    for (; i < block.length; i++) {
      if (block[i] === '{') depth += 1;
      else if (block[i] === '}') {
        depth -= 1;
        if (depth === 0) return block.slice(start, i).replace(/[{}]/g, '').trim();
      }
    }
  } else if (delim === '"') {
    const end = block.indexOf('"', i + 1);
    if (end !== -1) return block.slice(i + 1, end).trim();
  }
  return undefined;
}

function parseBibEntries(raw: string): BibEntry[] {
  const entries: BibEntry[] = [];
  const blocks = raw.split(/(?=^\s*@)/m);
  for (const block of blocks) {
    const keyMatch = block.match(/^\s*@\w+\s*\{\s*([^,\s}]+)/);
    if (!keyMatch) continue;
    entries.push({
      key: keyMatch[1].trim(),
      title: extractBibField(block, 'title'),
      author: extractBibField(block, 'author'),
    });
  }
  return entries;
}

function escapeLatexCaption(name: string): string {
  return name
    .replace(/\.[^.]+$/, '')
    .replace(/([\\&#%$_{}~^])/g, '\\$1');
}

export interface LatexEditorProps {
  docId: string;
  workspaceId: string;
  docName: string;
  onWordCount?: (count: number) => void;
}

const latexTheme = (fontSize: number) =>
  EditorView.theme({
    '&': {
      height: '100%',
      fontSize: `${fontSize}px`,
      backgroundColor: 'transparent',
      color: 'var(--ink)',
    },
    '.cm-scroller': {
      overflow: 'auto',
      fontFamily: 'var(--font-mono)',
      lineHeight: '1.6',
    },
    '.cm-content': {
      caretColor: 'var(--ink)',
      padding: '6px 0',
    },
    '.cm-cursor, .cm-dropCursor': {
      borderLeftColor: 'var(--ink)',
    },
    '.cm-gutters': {
      backgroundColor: 'transparent',
      color: 'var(--ink-3)',
      borderRight: '1px solid var(--border)',
      paddingRight: '6px',
    },
    '.cm-activeLineGutter': {
      backgroundColor: 'var(--surface-2)',
      color: 'var(--ink)',
    },
    '.cm-activeLine': {
      backgroundColor: 'rgba(128, 128, 128, 0.08)',
    },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
      backgroundColor: 'rgba(99, 102, 241, 0.25)',
    },
    '&.cm-focused': {
      outline: 'none',
    },
  });

export function LatexEditor(props: LatexEditorProps) {
  let hostRef: HTMLDivElement | undefined;
  let view: EditorView | undefined;
  let currentDocId = props.docId;
  let bibEntries: BibEntry[] = [];

  const historyCompartment = new Compartment();
  const wrapCompartment = new Compartment();
  const lineNumCompartment = new Compartment();
  const fontCompartment = new Compartment();

  const [errorIdx, setErrorIdx] = createSignal(0);
  const [hasSelection, setHasSelection] = createSignal(false);

  const diagnostics = (): Diagnostic[] =>
    notesStore.buildResults[props.docId]?.diagnostics ?? [];

  const errors = () => diagnostics().filter((d) => d.severity === 'error');

  const countWords = (text: string) => {
    const trimmed = text.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  };

  const refreshBib = async (wsId: string) => {
    try {
      const raw = await getDriver().getBibtex(wsId);
      bibEntries = parseBibEntries(raw);
    } catch {
      bibEntries = [];
    }
  };

  const citeCompletionSource = (context: CompletionContext) => {
    const word = context.matchBefore(/\\cite[a-zA-Z]*\*?\{[^}]*/);
    if (!word) return null;
    const afterBrace = word.text.lastIndexOf('{');
    const afterComma = word.text.lastIndexOf(',');
    const sepIdx = Math.max(afterBrace, afterComma);
    const rawFragment = word.text.slice(sepIdx + 1);
    const leadingSpaces = rawFragment.length - rawFragment.trimStart().length;
    const from = word.from + sepIdx + 1 + leadingSpaces;

    return {
      from,
      options: bibEntries.map((entry) => ({
        label: entry.key,
        detail: entry.title?.slice(0, 48) || entry.author?.slice(0, 36) || 'BibTeX entry',
        type: 'variable',
      })),
    };
  };

  const jumpToLine = (lineNum: number) => {
    if (!view) return;
    const clamped = Math.max(1, Math.min(lineNum, view.state.doc.lines));
    const lineInfo = view.state.doc.line(clamped);
    view.dispatch({
      selection: { anchor: lineInfo.from },
      effects: EditorView.scrollIntoView(lineInfo.from, { y: 'center' }),
    });
    view.focus();
  };

  const triggerForwardSync = () => {
    if (!view) return;
    const build = notesStore.buildResults[props.docId];
    if (!build?.synctexRaw) return;
    const line = view.state.doc.lineAt(view.state.selection.main.head).number;
    const parsed = parseSyncTex(build.synctexRaw);
    const hit = forwardSync(parsed, line, `${props.docId}.tex`);
    if (hit) {
      emitAppEvent('scroll-to-rect', { docId: props.docId, ...hit });
    }
  };

  const handleAskAiSelection = () => {
    if (!view) return;
    const { from, to } = view.state.selection.main;
    if (from === to) return;
    const selected = view.state.sliceDoc(from, to).trim();
    if (!selected) return;
    layoutStore.openPanel('chat');
    emitAppEvent('chat-append', {
      docId: props.docId,
      text: `Regarding this LaTeX snippet:\n\`\`\`latex\n${selected}\n\`\`\`\n`,
    });
  };

  const handleDropFiles = async (files: FileList) => {
    if (!view) return;
    const valid = Array.from(files).filter((f) =>
      /\.(png|jpe?g|pdf|svg|eps)$/i.test(f.name),
    );
    if (valid.length === 0) return;

    const wsId = props.workspaceId;
    const docIdAtDrop = props.docId;
    const snippets: string[] = [];

    for (const file of valid) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        await getDriver().saveWorkspaceAsset(
          wsId,
          `figures/${file.name}`,
          bytes,
          file.type || 'application/octet-stream',
        );
        snippets.push(
          `\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=\\linewidth]{figures/${file.name}}\n  \\caption{${escapeLatexCaption(file.name)}}\n  \\label{fig:${file.name.replace(/[^a-zA-Z0-9]+/g, '_')}}\n\\end{figure}`,
        );
      } catch {
        // Ignore individual upload failure
      }
    }

    if (snippets.length > 0 && view && currentDocId === docIdAtDrop) {
      const pos = view.state.selection.main.head;
      view.dispatch({
        changes: { from: pos, to: pos, insert: `\n${snippets.join('\n\n')}\n` },
      });
    }
  };

  onMount(() => {
    if (!hostRef) return;
    const initial = notesStore.notesByDoc[props.docId] ?? '';
    props.onWordCount?.(countWords(initial));
    void refreshBib(props.workspaceId);

    const state = EditorState.create({
      doc: initial,
      extensions: [
        lineNumCompartment.of(settingsStore.settings.editorLineNumbers ? lineNumbers() : []),
        wrapCompartment.of(
          settingsStore.settings.editorWordWrap ? EditorView.lineWrapping : [],
        ),
        fontCompartment.of(latexTheme(settingsStore.settings.editorFontSize)),
        historyCompartment.of(history()),
        highlightActiveLine(),
        StreamLanguage.define(stex),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        katexPlugin,
        autocompletion({
          override: [citeCompletionSource, latexCompletions],
        }),
        cmPlaceholder('Start writing LaTeX…'),
        keymap.of([
          indentWithTab,
          {
            key: 'Mod-s',
            run: () => {
              void notesStore.persistDocNow(currentDocId);
              return true;
            },
          },
          {
            key: 'Mod-Enter',
            run: () => {
              triggerForwardSync();
              return true;
            },
          },
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        EditorView.domEventHandlers({
          drop: (event) => {
            if (event.dataTransfer?.files?.length) {
              event.preventDefault();
              void handleDropFiles(event.dataTransfer.files);
              return true;
            }
            return false;
          },
          dblclick: () => {
            triggerForwardSync();
            return false;
          },
        }),
        EditorView.updateListener.of((update) => {
          setHasSelection(update.state.selection.main.from !== update.state.selection.main.to);
          if (update.docChanged) {
            const text = update.state.doc.toString();
            props.onWordCount?.(countWords(text));
            notesStore.updateNote(
              currentDocId,
              text,
              settingsStore.settings.autoCompileDelay || 500,
            );
          }
        }),
      ],
    });

    view = new EditorView({ state, parent: hostRef });

    const unsubJump = onAppEvent('jump-to-line', ({ docId, line }) => {
      if (docId && docId !== props.docId) return;
      jumpToLine(line);
    });

    onCleanup(() => {
      unsubJump();
      view?.destroy();
      view = undefined;
    });
  });

  // Reset history & content cleanly when switching docId
  createEffect(() => {
    const docId = props.docId;
    const wsId = props.workspaceId;
    const nextText = notesStore.notesByDoc[docId] ?? '';

    if (docId !== currentDocId) {
      currentDocId = docId;
      setErrorIdx(0);
      void refreshBib(wsId);
      if (view) {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: nextText },
          effects: historyCompartment.reconfigure(history()),
        });
        props.onWordCount?.(countWords(nextText));
      }
    } else if (view && view.state.doc.toString() !== nextText && !view.hasFocus) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: nextText },
      });
      props.onWordCount?.(countWords(nextText));
    }
  });

  // Reactively sync editor settings
  createEffect(() => {
    const wrap = settingsStore.settings.editorWordWrap;
    const nums = settingsStore.settings.editorLineNumbers;
    const size = settingsStore.settings.editorFontSize;
    if (!view) return;
    view.dispatch({
      effects: [
        wrapCompartment.reconfigure(wrap ? EditorView.lineWrapping : []),
        lineNumCompartment.reconfigure(nums ? lineNumbers() : []),
        fontCompartment.reconfigure(latexTheme(size)),
      ],
    });
  });

  const activeError = () => {
    const list = errors();
    if (list.length === 0) return null;
    return list[Math.min(errorIdx(), list.length - 1)];
  };

  return (
    <div style={{ display: 'flex', 'flex-direction': 'column', flex: 1, overflow: 'hidden', position: 'relative' }}>
      <Show when={hasSelection()}>
        <div style={{ position: 'absolute', top: '8px', right: '14px', 'z-index': 10 }}>
          <button
            type="button"
            class="modal-btn primary"
            style={{ padding: '4px 10px', 'font-size': '11px' }}
            onClick={handleAskAiSelection}
          >
            Ask AI
          </button>
        </div>
      </Show>

      <div ref={hostRef} style={{ flex: 1, overflow: 'hidden' }} />

      <Show when={activeError()}>
        {(err) => (
          <div
            role="alert"
            style={{
              display: 'flex',
              'align-items': 'center',
              'justify-content': 'space-between',
              gap: '8px',
              padding: '6px 10px',
              'border-top': '1px solid var(--border)',
              background: 'rgba(239, 68, 68, 0.12)',
              'font-size': '12px',
            }}
          >
            <div style={{ flex: 1, overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
              <strong>{err().line ? `L${err().line}: ` : 'Error: '}</strong>
              {err().message}
            </div>
            <div style={{ display: 'flex', 'align-items': 'center', gap: '4px' }}>
              <Show when={errors().length > 1}>
                <button
                  type="button"
                  class="icon-btn"
                  aria-label="Previous error"
                  onClick={() => setErrorIdx((i) => (i - 1 + errors().length) % errors().length)}
                >
                  ‹
                </button>
                <span style={{ 'font-size': '11px', opacity: 0.75 }}>
                  {Math.min(errorIdx(), errors().length - 1) + 1}/{errors().length}
                </span>
                <button
                  type="button"
                  class="icon-btn"
                  aria-label="Next error"
                  onClick={() => setErrorIdx((i) => (i + 1) % errors().length)}
                >
                  ›
                </button>
              </Show>
              <Show when={err().line}>
                {(ln) => (
                  <button
                    type="button"
                    class="modal-btn secondary"
                    style={{ padding: '2px 8px', 'font-size': '11px' }}
                    onClick={() => jumpToLine(ln())}
                  >
                    Jump
                  </button>
                )}
              </Show>
              <Show when={notesStore.buildResults[props.docId]?.status !== 'unavailable'}>
                <button
                  type="button"
                  class="modal-btn primary"
                  style={{ padding: '2px 8px', 'font-size': '11px' }}
                  onClick={() => {
                    layoutStore.openPanel('chat');
                    emitAppEvent('chat-send', {
                      docId: props.docId,
                      message: `/fix ${err().line ? `Line ${err().line}: ` : ''}${err().message}`,
                    });
                  }}
                >
                  Fix with AI
                </button>
              </Show>
            </div>
          </div>
        )}
      </Show>
    </div>
  );
}
