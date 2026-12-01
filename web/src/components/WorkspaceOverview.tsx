import { createSignal, For, Show } from 'solid-js';
import type { WorkspaceWithDocs } from '../core/types';
import { IconBook, IconClose, IconDoc, IconLatex, IconTrash } from './Icons';

export interface WorkspaceOverviewProps {
  workspace: WorkspaceWithDocs | null;
  onAddPdf: () => void;
  onDropFiles: (files: File[]) => void;
  onSelectDoc: (wsId: string, docId: string) => void;
  onDeleteDoc: (docId: string, title: string) => void;
  onDeleteWorkspace: (wsId: string, name: string) => void;
  onClose: () => void;
}

export function WorkspaceOverview(props: WorkspaceOverviewProps) {
  const [dragActive, setDragActive] = createSignal(false);

  const docs = () => props.workspace?.docs ?? [];

  return (
    <div
      id="wsOverview"
      class={`ws-overview ${dragActive() ? 'drag-over' : ''}`}
      style={{ position: 'relative', flex: 1, height: '100%' }}
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          setDragActive(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragActive(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        if (e.dataTransfer?.files?.length) {
          props.onDropFiles(Array.from(e.dataTransfer.files));
        }
      }}
    >
      <Show when={dragActive()}>
        <div class="drop-hint">Drop PDF here to add to workspace</div>
      </Show>

      <div class="ws-ov-head">
        <div>
          <h2 id="wsTitle" style={{ margin: 0 }}>{props.workspace?.name || 'Workspace'}</h2>
          <div class="muted" id="wsSub" style={{ 'font-size': '11.5px' }}>
            {docs().length} document{docs().length !== 1 ? 's' : ''}
          </div>
        </div>
        <div class="ws-ov-actions" style={{ display: 'flex', 'align-items': 'center', gap: '6px' }}>
          <Show when={props.workspace}>
            {(ws) => (
              <button
                class="icon-btn small ws-ov-delete"
                title={`Delete workspace "${ws().name}"`}
                aria-label={`Delete workspace "${ws().name}"`}
                onClick={() => props.onDeleteWorkspace(ws().id, ws().name)}
                type="button"
              >
                <IconTrash size={14} />
              </button>
            )}
          </Show>
          <button
            class="pill-btn add-btn"
            id="wsAddPdfBtn"
            onClick={props.onAddPdf}
            type="button"
          >
            Add PDF
          </button>
          <button
            class="icon-btn small panel-close-btn"
            id="closeOverviewBtn"
            title="Close workspace overview"
            aria-label="Close workspace overview"
            onClick={props.onClose}
            type="button"
          >
            <IconClose size={13} />
          </button>
        </div>
      </div>

      <Show
        when={docs().length > 0}
        fallback={
          <div id="wsEmpty" class="panel-empty">
            <div class="panel-empty-icon">
              <IconBook size={48} />
            </div>
            <h3>
              {props.workspace ? `No documents in ${props.workspace.name}` : 'Welcome to Rsrch'}
            </h3>
            <p>
              Add a PDF or drag and drop files here to read and take notes side by side.
            </p>
            <button
              class="pill-btn add-btn"
              id="wsEmptyAddBtn"
              onClick={props.onAddPdf}
              type="button"
            >
              Add your first PDF
            </button>
          </div>
        }
      >
        <div id="wsGrid" class="ws-grid">
          <For each={docs()}>
            {(d) => {
              const displayName = () => d.noteTitle || d.name;
              return (
                <div
                  class="ws-card"
                  role="button"
                  tabIndex={0}
                  onClick={() => props.workspace && props.onSelectDoc(props.workspace.id, d.id)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      if (props.workspace) props.onSelectDoc(props.workspace.id, d.id);
                    }
                  }}
                >
                  <button
                    class="card-delete-btn"
                    title={`Delete "${displayName()}"`}
                    aria-label={`Delete "${displayName()}"`}
                    onClick={(e) => {
                      e.stopPropagation();
                      props.onDeleteDoc(d.id, displayName());
                    }}
                    type="button"
                  >
                    <IconClose size={12} />
                  </button>
                  <div class="thumb">
                    <Show
                      when={d.docType === 'latex'}
                      fallback={<IconDoc size={32} />}
                    >
                      <IconLatex size={32} />
                    </Show>
                  </div>
                  <b>{displayName()}</b>
                  <small>{d.docType === 'latex' ? 'LaTeX • Code' : `${d.tag || 'PDF'} • Notes`}</small>
                </div>
              );
            }}
          </For>
        </div>
      </Show>
    </div>
  );
}
