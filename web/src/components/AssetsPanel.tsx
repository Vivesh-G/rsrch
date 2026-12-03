import { createEffect, createSignal, For, Show } from 'solid-js';
import type { AssetRecord } from '../core/types';
import { getDriver, workspacesStore } from '../stores';

const formatBytes = (b: number) =>
  b < 1024 ? `${b} B` : b < 1024 * 1024 ? `${(b / 1024).toFixed(1)} KB` : `${(b / (1024 * 1024)).toFixed(1)} MB`;
const IS_FIG = /\.(png|jpe?g|svg|pdf|eps)$/i;

export function AssetsPanel() {
  let fileInputRef: HTMLInputElement | undefined;
  const [assets, setAssets] = createSignal<AssetRecord[]>([]);
  const [error, setError] = createSignal<string | null>(null);
  const [copiedPath, setCopiedPath] = createSignal<string | null>(null);

  const loadAssets = async (wsId: string) => {
    setError(null);
    try {
      const list = await getDriver().listWorkspaceAssets(wsId);
      if (workspacesStore.activeWorkspaceId() === wsId) setAssets(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load workspace assets');
    }
  };

  createEffect(() => {
    const wsId = workspacesStore.activeWorkspaceId();
    if (wsId) void loadAssets(wsId);
    else setAssets([]);
  });

  const handleUpload = async (files: FileList | null) => {
    const wsId = workspacesStore.activeWorkspaceId();
    if (!wsId || !files?.length) return;
    setError(null);
    try {
      for (const file of Array.from(files)) {
        const target = IS_FIG.test(file.name) ? `figures/${file.name}` : file.name;
        await getDriver().saveWorkspaceAsset(
          wsId, target, new Uint8Array(await file.arrayBuffer()), file.type || 'application/octet-stream',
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

  const handleCopy = (path: string) => {
    const snippet = IS_FIG.test(path) ? `\\includegraphics[width=\\linewidth]{${path}}` : path;
    void navigator.clipboard.writeText(snippet).catch(() => {});
    setCopiedPath(path);
    setTimeout(() => { if (copiedPath() === path) setCopiedPath(null); }, 1500);
  };

  return (
    <div class="panel-col">
      <div class="row-between">
        <span class="muted-sm">{assets().length} files</span>
        <button type="button" class="modal-btn primary btn-xs" onClick={() => fileInputRef?.click()}>
          + Upload Asset
        </button>
        <input
          ref={fileInputRef} type="file" multiple hidden
          onChange={(e) => { void handleUpload(e.currentTarget.files); e.currentTarget.value = ''; }}
        />
      </div>

      <Show when={error()}>
        {(msg) => (
          <div role="alert" class="alert-bar">
            <span>{msg()}</span>
            <button type="button" class="plain-btn" aria-label="Dismiss error" onClick={() => setError(null)}>✕</button>
          </div>
        )}
      </Show>

      <div class="scroll-list">
        <Show
          when={assets().length > 0}
          fallback={<div class="muted-sm pad-12">Upload figures, `.sty` styles, or `.bib` files to use in LaTeX documents.</div>}
        >
          <For each={assets()}>
            {(asset) => (
              <div class="asset-row" title={asset.path}>
                <div class="truncate flex-1">
                  <div>{asset.path}</div>
                  <div class="muted-xs">{formatBytes(asset.sizeBytes)}</div>
                </div>
                <div class="row-gap-4">
                  <button
                    type="button" class="modal-btn secondary btn-xxs"
                    aria-label={`Copy path for ${asset.path}`}
                    onClick={() => handleCopy(asset.path)}
                  >
                    {copiedPath() === asset.path ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button" class="icon-btn btn-xxs"
                    aria-label={`Delete ${asset.path}`}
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
