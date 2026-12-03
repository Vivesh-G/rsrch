import { createSignal, For, Show } from 'solid-js';
import { notesStore, settingsStore } from '../stores';
import { emitAppEvent } from './events';

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export function renderInlineMarkdown(md: string): string {
  const codeSpans: string[] = [];
  let h = escapeHtml(md).replace(/`([^`]+)`/g, (_m, inner: string) => `\u0000CODE${codeSpans.push(`<code>${inner}</code>`) - 1}\u0000`);
  h = h
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|\W)\*(.+?)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/\[\[([^\]]+)\]\]/g, '<span class="wiki">[[ $1 ]]</span>')
    .replace(/(^|\s)#(\w+)/g, '$1<span class="wiki">#$2</span>')
    .replace(/(?:^|\s)\[(?:p(?:age)?\.?\s*)?(\d+)\]/gi, (m, page: string) =>
      `${m.startsWith(' ') ? ' ' : ''}<button type="button" class="pdf-page-ref" data-page="${page}" title="Jump to page ${page}">[p. ${page}]</button>`,
    );
  return h.replace(/\u0000CODE(\d+)\u0000/g, (_m, idx: string) => codeSpans[+idx] ?? '');
}

export interface MarkdownEditorProps {
  docId: string;
  onWordCount?: (count: number) => void;
}

export function MarkdownEditor(props: MarkdownEditorProps) {
  const [mode, setMode] = createSignal<'edit' | 'preview' | 'split'>('split');
  const content = () => notesStore.notesByDoc[props.docId] ?? '';

  const update = (next: string) => {
    props.onWordCount?.(next.trim() ? next.trim().split(/\s+/).length : 0);
    notesStore.updateNote(props.docId, next, 350);
  };

  const toggleCheckbox = (lineIdx: number) => {
    const lines = content().split('\n');
    const line = lines[lineIdx];
    if (line === undefined) return;
    lines[lineIdx] = /^\s*-\s+\[\s\]\s/.test(line)
      ? line.replace(/^(\s*-\s+)\[\s\](\s)/, '$1[x]$2')
      : line.replace(/^(\s*-\s+)\[[xX]\](\s)/, '$1[ ]$2');
    update(lines.join('\n'));
  };

  const onPreviewClick = (e: MouseEvent) => {
    const page = Number.parseInt((e.target as HTMLElement | null)?.closest<HTMLElement>('.pdf-page-ref')?.dataset.page ?? '', 10);
    if (Number.isFinite(page) && page > 0) emitAppEvent('jump-to-page', { docId: props.docId, page });
  };

  return (
    <div class="panel-col">
      <div class="row-end">
        <div role="group" aria-label="Editor view mode" class="seg-group">
          <For each={['edit', 'split', 'preview'] as const}>
            {(m) => (
              <button type="button" class={`seg-btn ${mode() === m ? 'is-active' : ''}`} aria-pressed={mode() === m} onClick={() => setMode(m)}>
                {m}
              </button>
            )}
          </For>
        </div>
      </div>

      <div class="md-split">
        <Show when={mode() === 'edit' || mode() === 'split'}>
          <textarea
            class="code-textarea"
            aria-label="Markdown notes editor"
            value={content()}
            onInput={(e) => update(e.currentTarget.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                e.preventDefault(); e.stopPropagation();
                void notesStore.persistDocNow(props.docId);
              }
            }}
            placeholder="# Notes&#10;Write Markdown notes here. Cite PDF pages as [p. 3] to jump directly."
            style={{ 'font-size': `${settingsStore.settings.editorFontSize}px` }}
          />
        </Show>

        <Show when={mode() === 'preview' || mode() === 'split'}>
          <div class="markdown-preview" onClick={onPreviewClick} style={{ 'font-size': `${settingsStore.settings.editorFontSize + 1}px` }}>
            <For each={content().split('\n')}>
              {(line, idx) => {
                const t = line.trim();
                if (!t) return <div class="md-spacer" />;
                const hMatch = t.match(/^(#{1,3})\s+(.+)/);
                if (hMatch) return <div class={`md-h md-h${hMatch[1].length}`} innerHTML={renderInlineMarkdown(hMatch[2])} />;
                const chk = t.match(/^-\s+\[([ xX])\]\s+(.*)/);
                if (chk) {
                  const checked = chk[1].toLowerCase() === 'x';
                  return (
                    <label class="md-check">
                      <input type="checkbox" checked={checked} onChange={() => toggleCheckbox(idx())} />
                      <span class={checked ? 'is-checked' : ''} innerHTML={renderInlineMarkdown(chk[2])} />
                    </label>
                  );
                }
                if (t.startsWith('> ')) return <blockquote class="md-quote" innerHTML={renderInlineMarkdown(t.slice(2))} />;
                if (t.startsWith('- ') || t.startsWith('* ')) return <div class="md-bullet">• <span innerHTML={renderInlineMarkdown(t.slice(2))} /></div>;
                return <p class="md-p" innerHTML={renderInlineMarkdown(line)} />;
              }}
            </For>
          </div>
        </Show>
      </div>
    </div>
  );
}
