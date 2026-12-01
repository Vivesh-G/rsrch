import { createEffect, createSignal, For, Show } from 'solid-js';
import type { AssetRecord } from '../core/types';
import { getDriver, workspacesStore } from '../stores';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AssetsPanel() {
  let fileInputRef: HTMLInputElement | undefined;
  const [assets, setAssets] = createSignal<AssetRecord[]>([]);
  const [error, setError] = createSignal<string | null>(null);
  const [copiedPath, setCopiedPath] = createSignal<string | null>(null);

  const loadAssets = async (wsId: string) => {
    setError(null);
    try {
      const list = await getDriver().listWorkspaceAssets(wsId);
      if (workspacesStore.activeWorkspaceId() === wsId) {
        setAssets(list);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load workspace assets');
    }
  };

  createEffect(() => {
    const wsId = workspacesStore.activeWorkspaceId();
    if (wsId) {
      void loadAssets(wsId);
    } else {
      setAssets([]);
    }
  });

  const handleUpload = async (files: FileList | null) => {
    const wsId = workspacesStore.activeWorkspaceId();
    if (!wsId || !files || files.length === 0) return;
    setError(null);
    try {
      for (const file of Array.from(files)) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const targetPath = /\.(png|jpe?g|svg|pdf|eps)$/i.test(file.name)
          ? `figures/${file.name}`
          : file.name;
        await getDriver().saveWorkspaceAsset(
          wsId,
          targetPath,
          bytes,
          file.type || 'application/octet-stream',
        );
      }
      await loadAssets(wsId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    }
  };

  const handleDelete = async (path: string) => {
    const wsId = workspacesStore.activeWorkspaceId();
    if (!wsId) return;
    try {
      await getDriver().deleteWorkspaceAsset(wsId, path);
      await loadAssets(wsId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete asset');
    }
  };

  const handleCopySnippet = (path: string) => {
    const snippet = /\.(png|jpe?g|pdf|svg|eps)$/i.test(path)
      ? `\\includegraphics[width=\\linewidth]{${path}}`
      : path;
    void navigator.clipboard.writeText(snippet).catch(() => {});
    setCopiedPath(path);
    setTimeout(() => {
      if (copiedPath() === path) setCopiedPath(null);
    }, 1500);
  };

  return (
    <div style={{ display: 'flex', 'flex-direction': 'column', flex: 1, overflow: 'hidden', gap: '8px' }}>
      <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center' }}>
        <span style={{ 'font-size': '12px', opacity: 0.7 }}>{assets().length} files</span>
        <button
          type="button"
          class="modal-btn primary"
          style={{ padding: '4px 10px', 'font-size': '11px' }}
          onClick={() => fileInputRef?.click()}
        >
          + Upload Asset
        </button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          style={{ display: 'none' }}
          onChange={(e) => {
            void handleUpload(e.currentTarget.files);
            e.currentTarget.value = '';
          }}
        />
      </div>

      <Show when={error()}>
        {(msg) => (
          <div
            role="alert"
            style={{
              display: 'flex',
              'justify-content': 'space-between',
              padding: '6px 8px',
              'border-radius': '6px',
              background: 'rgba(239, 68, 68, 0.12)',
              color: '#ef4444',
              'font-size': '12px',
            }}
          >
            <span>{msg()}</span>
            <button
              type="button"
              aria-label="Dismiss error"
              onClick={() => setError(null)}
              style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}
            >
              ✕
            </button>
          </div>
        )}
      </Show>

      <div style={{ flex: 1, 'overflow-y': 'auto', display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
        <Show
          when={assets().length > 0}
          fallback={
            <div style={{ opacity: 0.6, 'font-size': '12px', padding: '12px' }}>
              Upload figures, `.sty` styles, or `.bib` files to use in LaTeX documents.
            </div>
          }
        >
          <For each={assets()}>
            {(asset) => (
              <div
                title={asset.path}
                style={{
                  display: 'flex',
                  'align-items': 'center',
                  'justify-content': 'space-between',
                  gap: '8px',
                  padding: '6px 8px',
                  'border-radius': '6px',
                  border: '1px solid var(--border)',
                  background: 'var(--bg-subtle)',
                  'font-size': '12px',
                }}
              >
                <div style={{ overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap', flex: 1 }}>
                  <div>{asset.path}</div>
                  <div style={{ 'font-size': '10px', opacity: 0.6 }}>{formatBytes(asset.sizeBytes)}</div>
                </div>
                <div style={{ display: 'flex', gap: '4px' }}>
                  <button
                    type="button"
                    class="modal-btn secondary"
                    aria-label={`Copy path for ${asset.path}`}
                    style={{ padding: '2px 6px', 'font-size': '11px' }}
                    onClick={() => handleCopySnippet(asset.path)}
                  >
                    {copiedPath() === asset.path ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    class="icon-btn"
                    aria-label={`Delete ${asset.path}`}
                    style={{ padding: '2px 6px', 'font-size': '11px' }}
                    onClick={() => void handleDelete(asset.path)}
                  >
                    ✕
                  </button>
                </div>
              </div>
            )}
          </For>
        </Show>
      </div>
    </div>
  );
}
