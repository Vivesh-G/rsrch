import { createSignal, For, Show } from 'solid-js';
import type { DocumentRecord } from '../core/types';
import { layoutStore, notesStore, workspacesStore } from '../stores';
import {
  IconCalendar,
  IconCheck,
  IconClose,
  IconDownload,
  IconPencil,
  IconSave,
} from './Icons';
import { LatexEditor } from './LatexEditor';
import { MarkdownEditor } from './MarkdownEditor';

const PRESET_TAGS = ['General', 'NLP', 'Architecture', 'Foundations', 'Strategy', 'ML'];

function tagClass(tag?: string): string {
  const key = (tag || '').toLowerCase();
  const map: Record<string, string> = {
    nlp: 'tag-nlp',
    architecture: 'tag-architecture',
    foundations: 'tag-foundations',
    strategy: 'tag-strategy',
    ml: 'tag-ml',
    uploaded: 'tag-uploaded',
    general: 'tag-uploaded',
  };
  return map[key] || 'tag-uploaded';
}

export interface NotesPanelProps {
  doc: DocumentRecord | null;
  onClose?: () => void;
}

export function NotesPanel(props: NotesPanelProps) {
  const [wordCount, setWordCount] = createSignal(0);
  const [tagMenuOpen, setTagMenuOpen] = createSignal(false);

  const isLatex = () => props.doc?.docType === 'latex';
  const currentTitle = () => (props.doc ? props.doc.noteTitle || props.doc.name : '');
  const formattedDate = () => {
    const raw = props.doc?.createdAt;
    const d = raw ? new Date(raw) : new Date();
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  };

  const handleDownload = () => {
    const doc = props.doc;
    if (!doc) return;
    const text = notesStore.notesByDoc[doc.id] ?? '';
    const ext = doc.docType === 'latex' ? '.tex' : '.md';
    const base = (doc.noteTitle || doc.name).replace(/\.(pdf|tex|md)$/i, '');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${base}${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <aside class={`notes ${!props.doc ? 'is-inactive' : ''}`} id="notesPanel" style={{ width: '100%', height: '100%' }}>
      <div class="notes-placeholder">
        <Show when={props.onClose}>
          <button
            class="icon-btn small panel-close-btn notes-placeholder-close"
            title="Close Notes panel (move to right sidebar)"
            aria-label="Close Notes panel"
            onClick={props.onClose}
            type="button"
          >
            <IconClose size={13} />
          </button>
        </Show>
        <div class="panel-empty-icon">
          <IconPencil size={36} />
        </div>
        <h3>Notes</h3>
        <p>Select a document to start writing markdown notes or LaTeX.</p>
      </div>

      <Show when={props.doc}>
        {(doc) => (
          <div class="notes-content">
            <div
              class="notes-head"
              style={{
                display: 'flex',
                'align-items': 'center',
                'justify-content': 'space-between',
                'margin-bottom': '12px',
                'min-width': 0,
                gap: '8px',
              }}
            >
              <div class="notes-meta" style={{ 'min-width': 0, flex: 1, overflow: 'hidden' }}>
                <div
                  class="crumbs"
                  style={{
                    'min-width': 0,
                    overflow: 'hidden',
                    'white-space': 'nowrap',
                    'text-overflow': 'ellipsis',
                    display: 'flex',
                    'align-items': 'center',
                    gap: '4px',
                  }}
                >
                  <span style={{ 'flex-shrink': 0 }}>{isLatex() ? 'LaTeX' : 'Notes'}</span>
                  <span class="crumb-sep" style={{ 'flex-shrink': 0 }}>/</span>
                  <b
                    id="crumbLabel"
                    class="crumb-title"
                    title={currentTitle()}
                    style={{
                      'font-size': '14px',
                      overflow: 'hidden',
                      'text-overflow': 'ellipsis',
                      'white-space': 'nowrap',
                      'min-width': 0,
                      flex: 1,
                    }}
                  >
                    {currentTitle() || '—'}
                  </b>
                </div>
              </div>

              <div class="notes-actions" style={{ display: 'flex', gap: '6px', 'flex-shrink': 0 }}>
                <Show when={isLatex()}>
                  <button
                    type="button"
                    class="pill-btn add-btn"
                    disabled={notesStore.isCompiling()}
                    onClick={async () => {
                      const res = await notesStore.compileLatex(doc().id);
                      if (res.status === 'success') {
                        layoutStore.openPanel('viewer');
                      }
                    }}
                    style={{ padding: '4px 10px', 'font-size': '11.5px', height: '26px' }}
                  >
                    {notesStore.isCompiling() ? 'Compiling…' : 'Compile'}
                  </button>
                </Show>
                <button
                  class={`icon-btn small save-btn ${notesStore.saveStatus() === 'saved' ? 'is-saved' : ''}`}
                  id="saveBtn"
                  title="Save note (Ctrl+S)"
                  aria-label="Save note"
                  onClick={() => void notesStore.persistDocNow(doc().id)}
                  type="button"
                >
                  <Show when={notesStore.saveStatus() === 'saved'} fallback={<IconSave size={13} />}>
                    <IconCheck size={13} />
                  </Show>
                </button>
                <button
                  class="icon-btn small"
                  id="downloadNoteBtn"
                  title={isLatex() ? 'Download LaTeX source (.tex)' : 'Download note as Markdown'}
                  aria-label={isLatex() ? 'Download LaTeX source' : 'Download note as Markdown'}
                  onClick={handleDownload}
                  type="button"
                >
                  <IconDownload size={13} />
                </button>
                <Show when={props.onClose}>
                  <button
                    class="icon-btn small panel-close-btn"
                    id="closeNotesBtn"
                    title="Close Notes panel (move to right sidebar)"
                    aria-label="Close Notes panel"
                    onClick={props.onClose}
                    type="button"
                  >
                    <IconClose size={13} />
                  </button>
                </Show>
              </div>
            </div>

            <div class="meta">
              <span class="date" id="noteDate">
                <IconCalendar size={12} class="meta-icon" />
                <span>{formattedDate()}</span>
              </span>

              <div class="tag-picker-wrap">
                <span
                  class={`tag ${tagClass(doc().tag)}`}
                  id="metaTag"
                  role="button"
                  tabIndex={0}
                  aria-haspopup="true"
                  aria-expanded={tagMenuOpen()}
                  onClick={() => setTagMenuOpen((v) => !v)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setTagMenuOpen((v) => !v);
                    } else if (e.key === 'Escape') {
                      setTagMenuOpen(false);
                    }
                  }}
                >
                  {doc().tag || 'General'}
                </span>

                <Show when={tagMenuOpen()}>
                  <div class="tag-dropdown-menu">
                    <div class="tag-dropdown-head">
                      <span>Category Tags</span>
                      <button
                        class="tag-dropdown-close"
                        onClick={() => setTagMenuOpen(false)}
                        type="button"
                      >
                        <IconClose size={10} />
                      </button>
                    </div>
                    <div class="tag-dropdown-presets">
                      <For each={PRESET_TAGS}>
                        {(t) => (
                          <button
                            type="button"
                            class={`tag-preset-btn ${tagClass(t)} ${
                              (doc().tag || 'General').toLowerCase() === t.toLowerCase()
                                ? 'selected'
                                : ''
                            }`}
                            onClick={() => {
                              void workspacesStore.updateDocumentTag(doc().id, t);
                              setTagMenuOpen(false);
                            }}
                          >
                            {t}
                          </button>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>
              </div>

              <span style={{ 'margin-left': 'auto', 'font-size': '11px', opacity: 0.6 }}>
                {wordCount()} words
                <Show when={notesStore.saveStatus() === 'saved' && notesStore.lastSavedTime()}>
                  <span> · Saved {notesStore.lastSavedTime()}</span>
                </Show>
              </span>
            </div>

            <Show
              when={isLatex()}
              fallback={<MarkdownEditor docId={doc().id} onWordCount={setWordCount} />}
            >
              <LatexEditor
                docId={doc().id}
                workspaceId={doc().workspaceId}
                docName={doc().name}
                onWordCount={setWordCount}
              />
            </Show>
          </div>
        )}
      </Show>
    </aside>
  );
}
