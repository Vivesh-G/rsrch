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
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;

  const saveNow = async (wsId: string, text: string) => {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = undefined;
    }
    setStatus('saving');
    try {
      await getDriver().saveBibtex(wsId, text);
      if (workspacesStore.activeWorkspaceId() === wsId) {
        setStatus('saved');
      }
    } catch {
      if (workspacesStore.activeWorkspaceId() === wsId) {
        setStatus('error');
      }
    }
  };

  createEffect(() => {
    const wsId = workspacesStore.activeWorkspaceId();
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = undefined;
    }
    setStatus('idle');
    if (!wsId) {
      setContent('');
      return;
    }
    let cancelled = false;
    void getDriver()
      .getBibtex(wsId)
      .then((text) => {
        if (!cancelled) setContent(text);
      })
      .catch(() => {
        if (!cancelled) setStatus('error');
      });

    onCleanup(() => {
      cancelled = true;
      if (debounceTimer) clearTimeout(debounceTimer);
    });
  });

  const handleInput = (next: string) => {
    setContent(next);
    const wsId = workspacesStore.activeWorkspaceId();
    if (!wsId) return;
    setStatus('saving');
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      void saveNow(wsId, next);
    }, 500);
  };

  const entryCount = () => (content().match(/^\s*@\w+\s*\{/gm) ?? []).length;

  return (
    <div style={{ display: 'flex', 'flex-direction': 'column', flex: 1, overflow: 'hidden', gap: '8px' }}>
      <div
        style={{
          display: 'flex',
          'justify-content': 'space-between',
          'align-items': 'center',
          'font-size': '12px',
        }}
      >
        <span style={{ opacity: 0.7 }}>
          references.bib · {entryCount()} {entryCount() === 1 ? 'entry' : 'entries'}
        </span>
        <div style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
          <span
            style={{
              opacity: 0.75,
              color: status() === 'error' ? '#ef4444' : undefined,
            }}
          >
            {status() === 'saving'
              ? 'Saving…'
              : status() === 'saved'
                ? 'Saved'
                : status() === 'error'
                  ? 'Save failed'
                  : ''}
          </span>
          <button
            type="button"
            class="modal-btn secondary"
            style={{ padding: '2px 8px', 'font-size': '11px' }}
            onClick={() => {
              const wsId = workspacesStore.activeWorkspaceId();
              if (wsId) void saveNow(wsId, content());
            }}
          >
            Save
          </button>
        </div>
      </div>

      <textarea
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
        style={{
          flex: 1,
          width: '100%',
          resize: 'none',
          padding: '10px',
          'border-radius': '6px',
          border: '1px solid var(--border)',
          background: 'var(--bg-subtle)',
          color: 'var(--text)',
          'font-family': 'var(--font-mono)',
          'font-size': `${settingsStore.settings.editorFontSize}px`,
          'line-height': '1.55',
        }}
      />
    </div>
  );
}
