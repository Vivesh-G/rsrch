import { autocompletion, type CompletionContext } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { defaultHighlightStyle, StreamLanguage, syntaxHighlighting } from '@codemirror/language';
import { stex } from '@codemirror/legacy-modes/mode/stex';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView, highlightActiveLine, keymap, lineNumbers, placeholder as cmPlaceholder } from '@codemirror/view';
import { createEffect, createSignal, onCleanup, onMount, Show } from 'solid-js';
import { forwardSync, parseSyncTex } from '../core/synctex';
import type { Diagnostic } from '../core/types';
import { prewarmLatexEngine } from '../core/wasmtexEngine';
import { getDriver, layoutStore, notesStore, settingsStore } from '../stores';
import { emitAppEvent, onAppEvent } from './events';
import { katexPlugin } from './katexDecoration';
import { latexCompletions } from './latexAutocomplete';

interface BibEntry { key: string; title?: string; author?: string; }

function extractBibField(block: string, field: string): string | undefined {
  const m = block.match(new RegExp(`\\b${field}\\s*=\\s*`, 'i'));
  if (!m || m.index === undefined) return undefined;
  let i = m.index + m[0].length;
  if (block[i] === '{') {
    for (let depth = 0, start = i + 1; i < block.length; i++) {
      if (block[i] === '{') depth++;
      else if (block[i] === '}' && --depth === 0) return block.slice(start, i).replace(/[{}]/g, '').trim();
    }
  } else if (block[i] === '"') {
    const end = block.indexOf('"', i + 1);
    if (end !== -1) return block.slice(i + 1, end).trim();
  }
  return undefined;
}

function parseBibEntries(raw: string): BibEntry[] {
  return raw.split(/(?=^\s*@)/m).flatMap((block) => {
    const m = block.match(/^\s*@\w+\s*\{\s*([^,\s}]+)/);
    return m ? [{ key: m[1].trim(), title: extractBibField(block, 'title'), author: extractBibField(block, 'author') }] : [];
  });
}

const escapeCaption = (name: string) => name.replace(/\.[^.]+$/, '').replace(/([\\&#%$_{}~^])/g, '\\$1');
const countWords = (text: string) => (text.trim() ? text.trim().split(/\s+/).length : 0);

const latexTheme = (fontSize: number) =>
  EditorView.theme({
    '&': { height: '100%', fontSize: `${fontSize}px`, backgroundColor: 'transparent', color: 'var(--ink)' },
    '.cm-scroller': { overflow: 'auto', fontFamily: 'var(--font-mono)', lineHeight: '1.6' },
    '.cm-content': { caretColor: 'var(--ink)', padding: '6px 0' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--ink)' },
    '.cm-gutters': { backgroundColor: 'transparent', color: 'var(--ink-3)', borderRight: '1px solid var(--border)', paddingRight: '6px' },
    '.cm-activeLineGutter': { backgroundColor: 'var(--surface-2)', color: 'var(--ink)' },
    '.cm-activeLine': { backgroundColor: 'rgba(128, 128, 128, 0.08)' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: 'rgba(99, 102, 241, 0.25)' },
    '&.cm-focused': { outline: 'none' },
  });

export interface LatexEditorProps {
  docId: string; workspaceId: string; docName: string; onWordCount?: (count: number) => void;
}

export function LatexEditor(props: LatexEditorProps) {
  let hostRef: HTMLDivElement | undefined;
  let view: EditorView | undefined;
  let currentDocId = props.docId;
  let bibEntries: BibEntry[] = [];

  const historyComp = new Compartment();
  const wrapComp = new Compartment();
  const lineNumComp = new Compartment();
  const fontComp = new Compartment();

  const [errorIdx, setErrorIdx] = createSignal(0);
  const [hasSelection, setHasSelection] = createSignal(false);

  const errors = (): Diagnostic[] =>
    (notesStore.buildResults[props.docId]?.diagnostics ?? []).filter((d) => d.severity === 'error');

  const refreshBib = async (wsId: string) => {
    try { bibEntries = parseBibEntries(await getDriver().getBibtex(wsId)); } catch { bibEntries = []; }
  };

  const citeSource = (context: CompletionContext) => {
    const word = context.matchBefore(/\\cite[a-zA-Z]*\*?\{[^}]*/);
    if (!word) return null;
    const sep = Math.max(word.text.lastIndexOf('{'), word.text.lastIndexOf(','));
    const frag = word.text.slice(sep + 1);
    return {
      from: word.from + sep + 1 + (frag.length - frag.trimStart().length),
      options: bibEntries.map((e) => ({
        label: e.key, detail: e.title?.slice(0, 48) || e.author?.slice(0, 36) || 'BibTeX entry', type: 'variable',
      })),
    };
  };

  const jumpToLine = (lineNum: number) => {
    if (!view) return;
    const info = view.state.doc.line(Math.max(1, Math.min(lineNum, view.state.doc.lines)));
    view.dispatch({ selection: { anchor: info.from }, effects: EditorView.scrollIntoView(info.from, { y: 'center' }) });
    view.focus();
  };

  const triggerForwardSync = () => {
    const raw = view ? notesStore.buildResults[props.docId]?.synctexRaw : undefined;
    if (!view || !raw) return;
    const line = view.state.doc.lineAt(view.state.selection.main.head).number;
    const hit = forwardSync(parseSyncTex(raw), line, `${props.docId}.tex`);
    if (hit) emitAppEvent('scroll-to-rect', { docId: props.docId, ...hit });
  };

  const handleAskAiSelection = () => {
    if (!view) return;
    const { from, to } = view.state.selection.main;
    const selected = from === to ? '' : view.state.sliceDoc(from, to).trim();
    if (!selected) return;
    layoutStore.openPanel('chat');
    emitAppEvent('chat-append', { docId: props.docId, text: `Regarding this LaTeX snippet:\n\`\`\`latex\n${selected}\n\`\`\`\n` });
  };

  const handleDropFiles = async (files: FileList) => {
    const valid = Array.from(files).filter((f) => /\.(png|jpe?g|pdf|svg|eps)$/i.test(f.name));
    if (!view || !valid.length) return;
    const { workspaceId: wsId, docId } = props;
    const snippets: string[] = [];
    for (const file of valid) {
      try {
        await getDriver().saveWorkspaceAsset(wsId, `figures/${file.name}`, new Uint8Array(await file.arrayBuffer()), file.type || 'application/octet-stream');
        snippets.push(`\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=\\linewidth]{figures/${file.name}}\n  \\caption{${escapeCaption(file.name)}}\n  \\label{fig:${file.name.replace(/[^a-zA-Z0-9]+/g, '_')}}\n\\end{figure}`);
      } catch { /* ignore */ }
    }
    if (snippets.length && view && currentDocId === docId) {
      const pos = view.state.selection.main.head;
      view.dispatch({ changes: { from: pos, to: pos, insert: `\n${snippets.join('\n\n')}\n` } });
    }
  };

  onMount(() => {
    if (!hostRef) return;
    const initial = notesStore.notesByDoc[props.docId] ?? '';
    props.onWordCount?.(countWords(initial));
    void refreshBib(props.workspaceId);
    prewarmLatexEngine(settingsStore.settings);

    view = new EditorView({
      parent: hostRef,
      state: EditorState.create({
        doc: initial,
        extensions: [
          lineNumComp.of(settingsStore.settings.editorLineNumbers ? lineNumbers() : []),
          wrapComp.of(settingsStore.settings.editorWordWrap ? EditorView.lineWrapping : []),
          fontComp.of(latexTheme(settingsStore.settings.editorFontSize)),
          historyComp.of(history()),
          highlightActiveLine(),
          StreamLanguage.define(stex),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          katexPlugin,
          autocompletion({ override: [citeSource, latexCompletions] }),
          cmPlaceholder('Start writing LaTeX…'),
          keymap.of([
            indentWithTab,
            { key: 'Mod-s', run: () => { void notesStore.persistDocNow(currentDocId); return true; } },
            { key: 'Mod-Enter', run: () => { triggerForwardSync(); return true; } },
            ...defaultKeymap, ...historyKeymap,
          ]),
          EditorView.domEventHandlers({
            drop: (e) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); void handleDropFiles(e.dataTransfer.files); return true; } return false; },
            dblclick: () => { triggerForwardSync(); return false; },
          }),
          EditorView.updateListener.of((u) => {
            setHasSelection(u.state.selection.main.from !== u.state.selection.main.to);
            if (u.docChanged) {
              const text = u.state.doc.toString();
              props.onWordCount?.(countWords(text));
              notesStore.updateNote(currentDocId, text, settingsStore.settings.autoCompileDelay || 500);
            }
          }),
        ],
      }),
    });

    const unsubJump = onAppEvent('jump-to-line', ({ docId, line }) => { if (!docId || docId === props.docId) jumpToLine(line); });
    onCleanup(() => { unsubJump(); view?.destroy(); view = undefined; });
  });

  createEffect(() => {
    const docId = props.docId, wsId = props.workspaceId;
    const nextText = notesStore.notesByDoc[docId] ?? '';
    if (docId !== currentDocId) {
      currentDocId = docId;
      setErrorIdx(0);
      void refreshBib(wsId);
      if (view) {
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: nextText }, effects: historyComp.reconfigure(history()) });
        props.onWordCount?.(countWords(nextText));
      }
    } else if (view && view.state.doc.toString() !== nextText && !view.hasFocus) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: nextText } });
      props.onWordCount?.(countWords(nextText));
    }
  });

  createEffect(() => {
    const { editorWordWrap: wrap, editorLineNumbers: nums, editorFontSize: size } = settingsStore.settings;
    view?.dispatch({
      effects: [
        wrapComp.reconfigure(wrap ? EditorView.lineWrapping : []),
        lineNumComp.reconfigure(nums ? lineNumbers() : []),
        fontComp.reconfigure(latexTheme(size)),
      ],
    });
  });

  const activeError = () => {
    const list = errors();
    return list.length ? list[Math.min(errorIdx(), list.length - 1)] : null;
  };

  return (
    <div class="latex-host-wrap">
      <Show when={hasSelection()}>
        <div class="ask-ai-float">
          <button type="button" class="modal-btn primary btn-xs" onClick={handleAskAiSelection}>Ask AI</button>
        </div>
      </Show>

      <div ref={hostRef} class="flex-1 overflow-hidden" />

      <Show when={activeError()}>
        {(err) => (
          <div role="alert" class="latex-error-bar">
            <div class="truncate flex-1">
              <strong>{err().line ? `L${err().line}: ` : 'Error: '}</strong>
              {err().message}
            </div>
            <div class="row-gap-4">
              <Show when={errors().length > 1}>
                <button type="button" class="icon-btn" aria-label="Previous error" onClick={() => setErrorIdx((i) => (i - 1 + errors().length) % errors().length)}>‹</button>
                <span class="muted-xs">{Math.min(errorIdx(), errors().length - 1) + 1}/{errors().length}</span>
                <button type="button" class="icon-btn" aria-label="Next error" onClick={() => setErrorIdx((i) => (i + 1) % errors().length)}>›</button>
              </Show>
              <Show when={err().line}>
                {(ln) => <button type="button" class="modal-btn secondary btn-xxs" onClick={() => jumpToLine(ln())}>Jump</button>}
              </Show>
              <Show when={notesStore.buildResults[props.docId]?.status !== 'unavailable'}>
                <button
                  type="button" class="modal-btn primary btn-xxs"
                  onClick={() => {
                    layoutStore.openPanel('chat');
                    emitAppEvent('chat-send', { docId: props.docId, message: `/fix ${err().line ? `Line ${err().line}: ` : ''}${err().message}` });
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
