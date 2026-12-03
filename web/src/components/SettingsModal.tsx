import { createEffect, createSignal, For, Show } from 'solid-js';
import { createStore } from 'solid-js/store';
import { DEFAULT_APP_SETTINGS, type AiPersona, type AppSettings, type LatexEngineKind } from '../core/types';
import { settingsStore } from '../stores';
import { Modal } from './Modal';

const PRESET_MODELS = ['gemini-3.5-flash-lite', 'gemma-4-31b-it', 'gemini-3.1-flash-lite', 'gemini-2.5-flash-lite'];
const formatMb = (bytes: number | null) => (bytes == null ? 'Unknown' : `${(bytes / (1024 * 1024)).toFixed(1)} MB`);

export interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  onExportBackup?: () => void;
  onImportBackup?: () => void;
}

export function SettingsModal(props: SettingsModalProps) {
  const [draft, setDraft] = createStore<AppSettings>({ ...DEFAULT_APP_SETTINGS });
  const [showKey, setShowKey] = createSignal(false);
  const [testResult, setTestResult] = createSignal<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = createSignal(false);
  const [saving, setSaving] = createSignal(false);

  createEffect(() => {
    if (!props.open) return;
    setDraft({ ...settingsStore.settings });
    setTestResult(null);
    void settingsStore.refreshHealth();
  });

  const modelOptions = () => {
    const cur = draft.geminiModel.trim();
    return cur && !PRESET_MODELS.includes(cur) ? [cur, ...PRESET_MODELS] : PRESET_MODELS;
  };

  const handleTestKey = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await settingsStore.testApiKey(draft.geminiApiKey, draft.geminiModel);
      setTestResult(
        res.valid
          ? { ok: true, text: 'Key and model verified with Gemini API.' }
          : { ok: false, text: res.error || 'Key verification failed.' },
      );
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await settingsStore.updateSettings({
        ...draft,
        userName: draft.userName.trim() || 'Researcher',
        userAffiliation: draft.userAffiliation.trim(),
        geminiApiKey: draft.geminiApiKey.trim(),
        geminiModel: draft.geminiModel.trim() || 'gemini-3.5-flash-lite',
        wasmtexAssetBaseUrl: draft.wasmtexAssetBaseUrl.trim() || '/',
      });
      props.onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    await settingsStore.resetPreferences();
    setDraft({ ...settingsStore.settings });
  };

  return (
    <Modal open={props.open} title="Settings & Local Storage" onClose={props.onClose} maxWidth="580px">
      <div class="form-stack">
        <div class="form-grid-2">
          <label class="field-col">
            <span>Your Name</span>
            <input class="field-input" type="text" value={draft.userName} onInput={(e) => setDraft('userName', e.currentTarget.value)} />
          </label>
          <label class="field-col">
            <span>Affiliation</span>
            <input class="field-input" type="text" value={draft.userAffiliation} onInput={(e) => setDraft('userAffiliation', e.currentTarget.value)} />
          </label>
        </div>

        <div class="field-col">
          <label for="geminiApiKeyInput">Gemini API Key (stored locally in this browser only)</label>
          <div class="row-gap-6">
            <input
              id="geminiApiKeyInput" class="field-input flex-1"
              type={showKey() ? 'text' : 'password'} placeholder="AIza…"
              value={draft.geminiApiKey} onInput={(e) => setDraft('geminiApiKey', e.currentTarget.value)}
            />
            <button type="button" class="modal-btn secondary" onClick={() => setShowKey((v) => !v)}>
              {showKey() ? 'Hide' : 'Show'}
            </button>
            <button type="button" class="modal-btn secondary" disabled={testing()} onClick={() => void handleTestKey()}>
              {testing() ? 'Testing…' : 'Test Key'}
            </button>
          </div>
          <Show when={testResult()}>
            {(res) => <div class={`fs-12 ${res().ok ? 'text-success' : 'text-danger'}`}>{res().text}</div>}
          </Show>
        </div>

        <div class="form-grid-2">
          <label class="field-col">
            <span>Gemini Model</span>
            <select class="field-input" value={draft.geminiModel} onChange={(e) => setDraft('geminiModel', e.currentTarget.value)}>
              <For each={modelOptions()}>{(m) => <option value={m}>{m}</option>}</For>
            </select>
          </label>
          <label class="field-col">
            <span>AI Persona</span>
            <select class="field-input" value={draft.aiPersona} onChange={(e) => setDraft('aiPersona', e.currentTarget.value as AiPersona)}>
              <option value="academic">Academic</option>
              <option value="concise">Concise</option>
              <option value="pedagogical">Pedagogical</option>
            </select>
          </label>
        </div>

        <div class="form-grid-2">
          <label class="field-col">
            <span>Temperature ({draft.aiTemperature.toFixed(2)})</span>
            <input type="range" min="0" max="1" step="0.05" value={draft.aiTemperature} onInput={(e) => setDraft('aiTemperature', Number.parseFloat(e.currentTarget.value))} />
          </label>
          <label class="field-col">
            <span>Editor Font Size ({draft.editorFontSize}px)</span>
            <input type="range" min="11" max="20" step="1" value={draft.editorFontSize} onInput={(e) => setDraft('editorFontSize', Number.parseInt(e.currentTarget.value, 10))} />
          </label>
        </div>

        <div class="row-gap-16">
          <label class="check-label">
            <input type="checkbox" checked={draft.editorWordWrap} onChange={(e) => setDraft('editorWordWrap', e.currentTarget.checked)} />
            Word wrap
          </label>
          <label class="check-label">
            <input type="checkbox" checked={draft.editorLineNumbers} onChange={(e) => setDraft('editorLineNumbers', e.currentTarget.checked)} />
            Line numbers
          </label>
        </div>

        <div class="form-grid-1-2">
          <label class="field-col">
            <span>LaTeX Engine (WasmTeX)</span>
            <select class="field-input" value={draft.latexEngine} onChange={(e) => setDraft('latexEngine', e.currentTarget.value as LatexEngineKind)}>
              <option value="pdflatex">pdfLaTeX</option>
              <option value="xelatex">XeLaTeX</option>
              <option value="lualatex">LuaLaTeX</option>
            </select>
          </label>
          <label class="field-col">
            <span>WasmTeX Asset Base URL</span>
            <input class="field-input" type="text" placeholder="/" value={draft.wasmtexAssetBaseUrl} onInput={(e) => setDraft('wasmtexAssetBaseUrl', e.currentTarget.value)} />
          </label>
        </div>

        <Show when={settingsStore.health()}>
          {(h) => (
            <div class="health-box">
              <div>IndexedDB: <strong>{h().indexedDbOk ? 'Active' : 'Error'}</strong></div>
              <div>Persistent Storage: <strong>{h().persisted ? 'Granted' : 'Standard'}</strong></div>
              <div>Storage Used: <strong>{formatMb(h().usageBytes)}</strong></div>
              <div>WASM LaTeX: <strong>{h().latexEngineReady ? 'Loaded' : 'Not mounted'}</strong></div>
              <Show when={props.onExportBackup || props.onImportBackup}>
                <div class="health-actions">
                  <Show when={props.onExportBackup}>
                    <button type="button" class="modal-btn secondary flex-1 btn-sm" onClick={props.onExportBackup}>Export Backup (.zip)</button>
                  </Show>
                  <Show when={props.onImportBackup}>
                    <button type="button" class="modal-btn secondary flex-1 btn-sm" onClick={props.onImportBackup}>Import Backup (.zip)</button>
                  </Show>
                </div>
              </Show>
            </div>
          )}
        </Show>

        <div class="modal-footer-bar">
          <button type="button" class="modal-btn secondary" onClick={() => void handleReset()}>Restore Defaults</button>
          <div class="row-gap-8">
            <button type="button" class="modal-btn secondary" onClick={props.onClose}>Cancel</button>
            <button type="button" class="modal-btn primary" disabled={saving()} onClick={() => void handleSave()}>
              {saving() ? 'Saving…' : 'Save Settings'}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
