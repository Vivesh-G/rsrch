import { createSignal, For, Show } from 'solid-js';
import { notesStore, settingsStore } from '../stores';
import { emitAppEvent } from './events';

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Hardened inline Markdown renderer:
 * - Protects inline code spans first with placeholders
 * - Renders links before `#tags`
 * - Uses `(^|\s)#(\w+)` so `&#39;` apostrophes and URL `#fragments` are never mangled
 */
export function renderInlineMarkdown(md: string): string {
  const codeSpans: string[] = [];
  let h = escapeHtml(md).replace(/`([^`]+)`/g, (_m, inner: string) => {
    const idx = codeSpans.push(`<code>${inner}</code>`) - 1;
    return `\u0000CODE${idx}\u0000`;
  });

  h = h
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|\W)\*(.+?)\*/g, '$1<em>$2</em>')
    .replace(
      /\[([^\]]+)\]\((https?:[^)]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>',
    )
    .replace(/\[\[([^\]]+)\]\]/g, '<span class="wiki">[[ $1 ]]</span>')
    .replace(/(^|\s)#(\w+)/g, '$1<span class="wiki">#$2</span>')
    .replace(/(?:^|\s)\[(?:p(?:age)?\.?\s*)?(\d+)\]/gi, (match, pageNum: string) => {
      const prefix = match.startsWith(' ') ? ' ' : '';
      return `${prefix}<button type="button" class="pdf-page-ref" data-page="${pageNum}" title="Jump to page ${pageNum}">[p. ${pageNum}]</button>`;
    });

  return h.replace(/\u0000CODE(\d+)\u0000/g, (_m, idx: string) => codeSpans[Number(idx)] ?? '');
}

export interface MarkdownEditorProps {
  docId: string;
  onWordCount?: (count: number) => void;
}

export function MarkdownEditor(props: MarkdownEditorProps) {
  const [mode, setMode] = createSignal<'edit' | 'preview' | 'split'>('split');

  const content = () => notesStore.notesByDoc[props.docId] ?? '';

  const update = (next: string) => {
    const words = next.trim() ? next.trim().split(/\s+/).length : 0;
    props.onWordCount?.(words);
    notesStore.updateNote(props.docId, next, 350);
  };

  const toggleCheckboxAtLine = (lineIdx: number) => {
    const lines = content().split('\n');
    const line = lines[lineIdx];
    if (line === undefined) return;
    if (/^\s*-\s+\[\s\]\s/.test(line)) {
      lines[lineIdx] = line.replace(/^(\s*-\s+)\[\s\](\s)/, '$1[x]$2');
    } else if (/^\s*-\s+\[[xX]\]\s/.test(line)) {
      lines[lineIdx] = line.replace(/^(\s*-\s+)\[[xX]\](\s)/, '$1[ ]$2');
    }
    update(lines.join('\n'));
  };

  const handlePreviewClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null;
    const btn = target?.closest<HTMLElement>('.pdf-page-ref');
    if (btn?.dataset.page) {
      const page = Number.parseInt(btn.dataset.page, 10);
      if (Number.isFinite(page) && page > 0) {
        emitAppEvent('jump-to-page', { docId: props.docId, page });
      }
    }
  };

  return (
    <div style={{ display: 'flex', 'flex-direction': 'column', flex: 1, overflow: 'hidden', gap: '8px' }}>
      <div style={{ display: 'flex', gap: '4px', 'justify-content': 'flex-end', 'margin-bottom': '2px' }}>
        <div
          role="group"
          aria-label="Editor view mode"
          style={{
            display: 'inline-flex',
            background: 'var(--surface-2)',
            border: '1px solid var(--border)',
            'border-radius': '8px',
            padding: '2px',
            gap: '2px',
          }}
        >
          <For each={['edit', 'split', 'preview'] as const}>
            {(m) => (
              <button
                type="button"
                aria-pressed={mode() === m}
                onClick={() => setMode(m)}
                style={{
                  padding: '3px 10px',
                  'font-size': '11.5px',
                  'font-weight': mode() === m ? 600 : 400,
                  'text-transform': 'capitalize',
                  border: 'none',
                  'border-radius': '6px',
                  cursor: 'pointer',
                  background: mode() === m ? 'var(--surface)' : 'transparent',
                  color: mode() === m ? 'var(--ink)' : 'var(--ink-2)',
                }}
              >
                {m}
              </button>
            )}
          </For>
        </div>
      </div>

      <div style={{ display: 'flex', flex: 1, gap: '10px', overflow: 'hidden' }}>
        <Show when={mode() === 'edit' || mode() === 'split'}>
          <textarea
            aria-label="Markdown notes editor"
            value={content()}
            onInput={(e) => update(e.currentTarget.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                e.preventDefault();
                e.stopPropagation();
                void notesStore.persistDocNow(props.docId);
              }
            }}
            placeholder="# Notes&#10;Write Markdown notes here. Cite PDF pages as [p. 3] to jump directly."
            style={{
              flex: 1,
              resize: 'none',
              padding: '10px',
              'border-radius': '6px',
              border: '1px solid var(--border)',
              background: 'var(--bg-subtle)',
              color: 'var(--text)',
              'font-family': 'var(--font-mono)',
              'font-size': `${settingsStore.settings.editorFontSize}px`,
              'line-height': '1.6',
            }}
          />
        </Show>

        <Show when={mode() === 'preview' || mode() === 'split'}>
          <div
            class="markdown-preview"
            onClick={handlePreviewClick}
            style={{
              flex: 1,
              'overflow-y': 'auto',
              padding: '10px 14px',
              'border-radius': '6px',
              border: '1px solid var(--border)',
              background: 'var(--bg)',
              'font-size': `${settingsStore.settings.editorFontSize + 1}px`,
              'line-height': '1.65',
            }}
          >
            <For each={content().split('\n')}>
              {(line, idx) => {
                const trimmed = line.trim();
                if (!trimmed) return <div style={{ height: '0.6em' }} />;
                const hMatch = trimmed.match(/^(#{1,3})\s+(.+)/);
                if (hMatch) {
                  const sizes = ['1.4em', '1.2em', '1.05em'];
                  return (
                    <div
                      style={{
                        'font-size': sizes[hMatch[1].length - 1],
                        'font-weight': 700,
                        margin: '0.5em 0 0.25em',
                      }}
                      innerHTML={renderInlineMarkdown(hMatch[2])}
                    />
                  );
                }
                const chkMatch = trimmed.match(/^-\s+\[([ xX])\]\s+(.*)/);
                if (chkMatch) {
                  const checked = chkMatch[1].toLowerCase() === 'x';
                  return (
                    <label style={{ display: 'flex', 'align-items': 'center', gap: '8px', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleCheckboxAtLine(idx())}
                      />
                      <span
                        style={{ 'text-decoration': checked ? 'line-through' : 'none', opacity: checked ? 0.6 : 1 }}
                        innerHTML={renderInlineMarkdown(chkMatch[2])}
                      />
                    </label>
                  );
                }
                if (trimmed.startsWith('> ')) {
                  return (
                    <blockquote
                      style={{
                        margin: '4px 0',
                        padding: '2px 10px',
                        'border-left': '3px solid var(--border-strong)',
                        opacity: 0.85,
                      }}
                      innerHTML={renderInlineMarkdown(trimmed.slice(2))}
                    />
                  );
                }
                if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
                  return (
                    <div style={{ 'padding-left': '14px' }}>
                      • <span innerHTML={renderInlineMarkdown(trimmed.slice(2))} />
                    </div>
                  );
                }
                return <p style={{ margin: '3px 0' }} innerHTML={renderInlineMarkdown(line)} />;
              }}
            </For>
          </div>
        </Show>
      </div>
    </div>
  );
}
