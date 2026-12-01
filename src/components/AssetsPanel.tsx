import React, { useState, useEffect, useCallback, useRef } from 'react';
import type { Workspace, WorkspaceAsset } from '../types';
import { api } from '../services/api';
import { useFileDrop } from '../hooks/useFileDrop';
import { IconClose, IconDoc, IconPlus, IconCopy, IconCheck, IconTrash } from './Icons';

interface AssetsPanelProps {
  workspace: Workspace | null;
  style?: React.CSSProperties;
  onClose?: () => void;
  dragHandle?: React.ReactNode;
}

const IMAGE_ASSET_RE = /\.(png|jpe?g|pdf|eps|svg)$/i;

export const AssetsPanel: React.FC<AssetsPanelProps> = ({
  workspace,
  style,
  onClose,
  dragHandle,
}) => {
  const workspaceId = workspace?.id ?? null;
  const [assets, setAssets] = useState<WorkspaceAsset[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [deletingPath, setDeletingPath] = useState<string | null>(null);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeWsRef = useRef<string | null>(workspaceId);
  activeWsRef.current = workspaceId;
  const fetchSeqRef = useRef(0);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const fetchAssets = useCallback(async (targetWsId: string | null = workspaceId) => {
    const seq = ++fetchSeqRef.current;
    if (!targetWsId) {
      setAssets([]);
      setErrorMsg(null);
      return;
    }
    try {
      const list = await api.getWorkspaceAssets(targetWsId);
      if (fetchSeqRef.current !== seq || activeWsRef.current !== targetWsId) return;
      setAssets(list);
      setErrorMsg(null);
    } catch (err) {
      console.error('Failed to fetch assets', err);
      if (fetchSeqRef.current !== seq || activeWsRef.current !== targetWsId) return;
      setAssets([]);
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load workspace assets.');
    }
  }, [workspaceId]);

  useEffect(() => {
    setErrorMsg(null);
    setDeletingPath(null);
    void fetchAssets(workspaceId);
    return () => {
      // Invalidate any in-flight request from the previous workspace.
      fetchSeqRef.current += 1;
    };
  }, [workspaceId, fetchAssets]);

  const uploadFiles = useCallback(async (files: File[]) => {
    if (!workspaceId || files.length === 0) return;
    const targetWsId = workspaceId;
    setIsUploading(true);
    setErrorMsg(null);
    try {
      await api.uploadWorkspaceAssets(targetWsId, files);
      if (activeWsRef.current === targetWsId) {
        await fetchAssets(targetWsId);
      }
    } catch (err) {
      console.error('Upload failed', err);
      if (activeWsRef.current === targetWsId) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to upload asset files.');
      }
    } finally {
      if (activeWsRef.current === targetWsId) {
        setIsUploading(false);
      }
    }
  }, [workspaceId, fetchAssets]);

  const handleCopySnippet = useCallback((assetPath: string) => {
    if (!navigator.clipboard?.writeText) return;
    const snippet = IMAGE_ASSET_RE.test(assetPath)
      ? `\\includegraphics[width=\\linewidth]{${assetPath}}`
      : assetPath;
    navigator.clipboard
      .writeText(snippet)
      .then(() => {
        setCopiedPath(assetPath);
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => setCopiedPath(null), 1500);
      })
      .catch(() => {
        setErrorMsg('Unable to copy to clipboard.');
      });
  }, []);

  const handleDeleteAsset = useCallback(async (assetPath: string) => {
    if (!workspaceId) return;
    const targetWsId = workspaceId;
    setDeletingPath(assetPath);
    setErrorMsg(null);
    try {
      await api.deleteWorkspaceAsset(targetWsId, assetPath);
      if (activeWsRef.current === targetWsId) {
        setAssets((prev) => prev.filter((a) => a.path !== assetPath));
      }
    } catch (err) {
      console.error('Failed to delete asset', err);
      if (activeWsRef.current === targetWsId) {
        setErrorMsg(err instanceof Error ? err.message : `Failed to delete "${assetPath}".`);
      }
    } finally {
      if (activeWsRef.current === targetWsId) {
        setDeletingPath((prev) => (prev === assetPath ? null : prev));
      }
    }
  }, [workspaceId]);

  const { dragActive, handleDrag, handleDrop } = useFileDrop(uploadFiles);

  if (!workspace) {
    return (
      <aside className="notes is-inactive" style={style}>
        <div className="notes-placeholder">
          {onClose && (
            <button
              className="icon-btn small panel-close-btn"
              onClick={onClose}
              title="Close Assets"
              aria-label="Close Assets"
              type="button"
            >
              <IconClose size={13} />
            </button>
          )}
          <h3>Assets</h3>
          <p>Select a workspace to manage assets.</p>
        </div>
      </aside>
    );
  }

  return (
    <aside
      className="notes"
      style={style}
      onDragEnter={handleDrag}
      onDragLeave={handleDrag}
      onDragOver={handleDrag}
      onDrop={handleDrop}
    >
      <div className="notes-content">
        <div className="notes-head" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px', minWidth: 0, gap: '8px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flex: 1, overflow: 'hidden' }}>
            {dragHandle && <span className="drag-handle-wrapper" style={{ flexShrink: 0 }}>{dragHandle}</span>}
            <div className="notes-meta" style={{ minWidth: 0, flex: 1, overflow: 'hidden' }}>
              <div className="crumbs" style={{ minWidth: 0, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span style={{ flexShrink: 0 }}>Workspace</span>
                <span className="crumb-sep" style={{ flexShrink: 0 }}>/</span>
                <b className="crumb-title" style={{ fontSize: '14px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flex: 1 }}>
                  Assets & Files
                </b>
              </div>
            </div>
            {isUploading && (
              <span className="save-badge saving" style={{ marginLeft: '8px', flexShrink: 0 }}>
                Uploading...
              </span>
            )}
          </div>
          <div className="notes-actions" style={{ display: 'flex', gap: '6px', flexShrink: 0, marginLeft: 'auto' }}>
            <button
              className="icon-btn small"
              onClick={() => {
                const input = document.createElement('input');
                input.type = 'file';
                input.multiple = true;
                input.onchange = (e) => {
                  const target = e.target as HTMLInputElement;
                  if (target.files && target.files.length > 0) {
                    void uploadFiles(Array.from(target.files));
                  }
                };
                input.click();
              }}
              title="Upload asset files"
              aria-label="Upload asset files"
              type="button"
            >
              <IconPlus size={13} />
            </button>
            {onClose && (
              <button
                className="icon-btn small panel-close-btn"
                onClick={onClose}
                title="Close Assets"
                aria-label="Close Assets"
                type="button"
              >
                <IconClose size={13} />
              </button>
            )}
          </div>
        </div>

        {errorMsg && (
          <div
            role="alert"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              padding: '8px 10px',
              marginBottom: '10px',
              borderRadius: '6px',
              fontSize: '12px',
              backgroundColor: 'var(--danger-subtle, rgba(220, 38, 38, 0.1))',
              color: 'var(--danger, #dc2626)',
              border: '1px solid var(--danger, #dc2626)',
            }}
          >
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{errorMsg}</span>
            <button
              className="icon-btn small"
              onClick={() => setErrorMsg(null)}
              title="Dismiss error"
              aria-label="Dismiss error"
              type="button"
            >
              <IconClose size={11} />
            </button>
          </div>
        )}

        <div
          style={{
            flex: 1,
            border: dragActive ? '2px dashed var(--accent, #007bff)' : '2px dashed transparent',
            backgroundColor: dragActive ? 'var(--surface-subtle)' : 'transparent',
            borderRadius: '6px',
            transition: 'all 0.2s ease',
            overflowY: 'auto',
          }}
        >
          {assets.length === 0 ? (
            <div style={{ textAlign: 'center', color: 'var(--text-tertiary, #888)', marginTop: '40px' }}>
              <p>No assets found.</p>
              <p>Drag & drop files here to upload to <code>figures/</code>.</p>
            </div>
          ) : (
            <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {assets.map((asset) => {
                const parts = asset.path.split('/');
                const fileName = parts.pop() || asset.path;
                const folderPrefix = parts.length > 0 ? `${parts.join('/')}/` : '';
                const isImage = IMAGE_ASSET_RE.test(asset.path);
                const isCopied = copiedPath === asset.path;
                const isDeleting = deletingPath === asset.path;
                return (
                  <li
                    key={asset.path}
                    title={asset.path}
                    style={{
                      padding: '8px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      fontSize: '13px',
                      borderBottom: '1px solid var(--border-subtle)',
                    }}
                  >
                    <IconDoc size={14} style={{ flexShrink: 0 }} />
                    <span
                      style={{
                        flex: 1,
                        minWidth: 0,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {folderPrefix && (
                        <span style={{ color: 'var(--text-tertiary)', fontSize: '12px' }}>
                          {folderPrefix}
                        </span>
                      )}
                      <span>{fileName}</span>
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                      <button
                        className="icon-btn small"
                        onClick={() => handleCopySnippet(asset.path)}
                        title={isImage ? `Copy \\includegraphics for ${asset.path}` : `Copy path ${asset.path}`}
                        aria-label={isImage ? `Copy LaTeX includegraphics for ${asset.path}` : `Copy path ${asset.path}`}
                        type="button"
                      >
                        {isCopied ? <IconCheck size={12} /> : <IconCopy size={12} />}
                      </button>
                      <button
                        className="icon-btn small"
                        onClick={() => void handleDeleteAsset(asset.path)}
                        disabled={isDeleting}
                        title={`Delete ${asset.path}`}
                        aria-label={`Delete ${asset.path}`}
                        type="button"
                      >
                        <IconTrash size={12} />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </aside>
  );
};
