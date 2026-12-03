import { createEffect, createSignal, onCleanup } from 'solid-js';
import { getDriver, settingsStore, workspacesStore } from '../stores';

const BIBTEX_PLACEHOLDER = `@article{vaswani2017,
  title={Attention Is All You Need},
  author={Vaswani, Ashish and others},
  year={2017}
}`;

export function BibtexPanel() {
  const [content, setContent] = createSignal('');
  const [status, setStatus] = createSignal<'idle' | 'saving' | 'saved' | 'error'>('idle');
  let timer: ReturnType<typeof setTimeout> | undefined;

  const saveNow = async (wsId: string, text: string) => {
    clearTimeout(timer);
    timer = undefined;
    setStatus('saving');
    try {
      await getDriver().saveBibtex(wsId, text);
      if (workspacesStore.activeWorkspaceId() === wsId) setStatus('saved');
    } catch {
      if (workspacesStore.activeWorkspaceId() === wsId) setStatus('error');
    }
  };

  createEffect(() => {
    const wsId = workspacesStore.activeWorkspaceId();
    clearTimeout(timer);
    timer = undefined;
    setStatus('idle');
    if (!wsId) { setContent(''); return; }
    let cancelled = false;
    void getDriver().getBibtex(wsId)
      .then((t) => { if (!cancelled) setContent(t); })
      .catch(() => { if (!cancelled) setStatus('error'); });
    onCleanup(() => { cancelled = true; clearTimeout(timer); });
  });

  const handleInput = (next: string) => {
    setContent(next);
    const wsId = workspacesStore.activeWorkspaceId();
    if (!wsId) return;
    setStatus('saving');
    clearTimeout(timer);
    timer = setTimeout(() => void saveNow(wsId, next), 500);
  };

  const count = () => (content().match(/^\s*@\w+\s*\{/gm) ?? []).length;
  const statusLabel = () =>
    status() === 'saving' ? 'Saving…' : status() === 'saved' ? 'Saved' : status() === 'error' ? 'Save failed' : '';

  return (
    <div class="panel-col">
      <div class="row-between fs-12">
        <span class="muted-sm">references.bib · {count()} {count() === 1 ? 'entry' : 'entries'}</span>
        <div class="row-gap-8">
          <span class={status() === 'error' ? 'text-danger' : 'muted-sm'}>{statusLabel()}</span>
          <button
            type="button" class="modal-btn secondary btn-xxs"
            onClick={() => { const wsId = workspacesStore.activeWorkspaceId(); if (wsId) void saveNow(wsId, content()); }}
          >
            Save
          </button>
        </div>
      </div>

      <textarea
        class="code-textarea"
        aria-label="Workspace BibTeX references"
        placeholder={BIBTEX_PLACEHOLDER}
        value={content()}
        onInput={(e) => handleInput(e.currentTarget.value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            e.stopPropagation();
            const wsId = workspacesStore.activeWorkspaceId();
            if (wsId) void saveNow(wsId, content());
          }
        }}
        style={{ 'font-size': `${settingsStore.settings.editorFontSize}px` }}
      />
    </div>
  );
}
