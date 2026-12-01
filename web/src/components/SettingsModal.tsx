import { createEffect, createSignal, For, Show } from 'solid-js';
import type { AiPersona, LatexEngineKind } from '../core/types';
import { settingsStore } from '../stores';
import { Modal } from './Modal';

const PRESET_MODELS = [
  'gemini-3.5-flash-lite',
  'gemma-4-31b-it',
  'gemini-3.1-flash-lite',
  'gemini-2.5-flash-lite',
];

export interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  onExportBackup?: () => void;
  onImportBackup?: () => void;
}

export function SettingsModal(props: SettingsModalProps) {
  const [userName, setUserName] = createSignal('');
  const [affiliation, setAffiliation] = createSignal('');
  const [apiKey, setApiKey] = createSignal('');
  const [showKey, setShowKey] = createSignal(false);
  const [model, setModel] = createSignal('gemini-3.5-flash-lite');
  const [temperature, setTemperature] = createSignal(0.2);
  const [persona, setPersona] = createSignal<AiPersona>('academic');
  const [fontSize, setFontSize] = createSignal(13);
  const [wordWrap, setWordWrap] = createSignal(true);
  const [lineNumbers, setLineNumbers] = createSignal(true);
  const [latexEngine, setLatexEngine] = createSignal<LatexEngineKind>('pdflatex');
  const [wasmtexAssetBaseUrl, setWasmtexAssetBaseUrl] = createSignal('/');
  const [testResult, setTestResult] = createSignal<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = createSignal(false);
  const [saving, setSaving] = createSignal(false);

  createEffect(() => {
    if (!props.open) return;
    const s = settingsStore.settings;
    setUserName(s.userName);
    setAffiliation(s.userAffiliation);
    setApiKey(s.geminiApiKey);
    setModel(s.geminiModel);
    setTemperature(s.aiTemperature);
    setPersona(s.aiPersona);
    setFontSize(s.editorFontSize);
    setWordWrap(s.editorWordWrap);
    setLineNumbers(s.editorLineNumbers);
    setLatexEngine(s.latexEngine);
    setWasmtexAssetBaseUrl(s.wasmtexAssetBaseUrl);
    setTestResult(null);
    void settingsStore.refreshHealth();
  });

  const modelOptions = () => {
    const current = model().trim();
    return current && !PRESET_MODELS.includes(current)
      ? [current, ...PRESET_MODELS]
      : PRESET_MODELS;
  };

  const handleTestKey = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await settingsStore.testApiKey(apiKey(), model());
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
        userName: userName().trim() || 'Researcher',
        userAffiliation: affiliation().trim(),
        geminiApiKey: apiKey().trim(),
        geminiModel: model().trim() || 'gemini-3.5-flash-lite',
        aiTemperature: temperature(),
        aiPersona: persona(),
        editorFontSize: fontSize(),
        editorWordWrap: wordWrap(),
        editorLineNumbers: lineNumbers(),
        latexEngine: latexEngine(),
        wasmtexAssetBaseUrl: wasmtexAssetBaseUrl().trim() || '/',
      });
      props.onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    await settingsStore.resetPreferences();
    const s = settingsStore.settings;
    setUserName(s.userName);
    setAffiliation(s.userAffiliation);
    setModel(s.geminiModel);
    setTemperature(s.aiTemperature);
    setPersona(s.aiPersona);
    setFontSize(s.editorFontSize);
    setWordWrap(s.editorWordWrap);
    setLineNumbers(s.editorLineNumbers);
  };

  const formatMb = (bytes: number | null) =>
    bytes == null ? 'Unknown' : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

  return (
    <Modal open={props.open} title="Settings & Local Storage" onClose={props.onClose} maxWidth="580px">
      <div style={{ display: 'flex', 'flex-direction': 'column', gap: '14px', 'font-size': '13px' }}>
        <div style={{ display: 'grid', 'grid-template-columns': '1fr 1fr', gap: '10px' }}>
          <label style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
            <span>Your Name</span>
            <input
              type="text"
              value={userName()}
              onInput={(e) => setUserName(e.currentTarget.value)}
              style={{ padding: '6px 8px', 'border-radius': '6px', border: '1px solid var(--border)', background: 'var(--bg-subtle)', color: 'var(--text)' }}
            />
          </label>
          <label style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
            <span>Affiliation</span>
            <input
              type="text"
              value={affiliation()}
              onInput={(e) => setAffiliation(e.currentTarget.value)}
              style={{ padding: '6px 8px', 'border-radius': '6px', border: '1px solid var(--border)', background: 'var(--bg-subtle)', color: 'var(--text)' }}
            />
          </label>
        </div>

        <div style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
          <label for="geminiApiKeyInput">Gemini API Key (stored locally in this browser only)</label>
          <div style={{ display: 'flex', gap: '6px' }}>
            <input
              id="geminiApiKeyInput"
              type={showKey() ? 'text' : 'password'}
              placeholder="AIza…"
              value={apiKey()}
              onInput={(e) => setApiKey(e.currentTarget.value)}
              style={{ flex: 1, padding: '6px 8px', 'border-radius': '6px', border: '1px solid var(--border)', background: 'var(--bg-subtle)', color: 'var(--text)' }}
            />
            <button
              type="button"
              class="modal-btn secondary"
              onClick={() => setShowKey((v) => !v)}
            >
              {showKey() ? 'Hide' : 'Show'}
            </button>
            <button
              type="button"
              class="modal-btn secondary"
              disabled={testing()}
              onClick={() => void handleTestKey()}
            >
              {testing() ? 'Testing…' : 'Test Key'}
            </button>
          </div>
          <Show when={testResult()}>
            {(res) => (
              <div style={{ 'font-size': '12px', color: res().ok ? '#22c55e' : '#ef4444' }}>
                {res().text}
              </div>
            )}
          </Show>
        </div>

        <div style={{ display: 'grid', 'grid-template-columns': '1fr 1fr', gap: '10px' }}>
          <label style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
            <span>Gemini Model</span>
            <select
              value={model()}
              onChange={(e) => setModel(e.currentTarget.value)}
              style={{ padding: '6px 8px', 'border-radius': '6px', border: '1px solid var(--border)', background: 'var(--bg-subtle)', color: 'var(--text)' }}
            >
              <For each={modelOptions()}>{(m) => <option value={m}>{m}</option>}</For>
            </select>
          </label>

          <label style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
            <span>AI Persona</span>
            <select
              value={persona()}
              onChange={(e) => setPersona(e.currentTarget.value as AiPersona)}
              style={{ padding: '6px 8px', 'border-radius': '6px', border: '1px solid var(--border)', background: 'var(--bg-subtle)', color: 'var(--text)' }}
            >
              <option value="academic">Academic</option>
              <option value="concise">Concise</option>
              <option value="pedagogical">Pedagogical</option>
            </select>
          </label>
        </div>

        <div style={{ display: 'grid', 'grid-template-columns': '1fr 1fr', gap: '10px' }}>
          <label style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
            <span>Temperature ({temperature().toFixed(2)})</span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={temperature()}
              onInput={(e) => setTemperature(Number.parseFloat(e.currentTarget.value))}
            />
          </label>

          <label style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
            <span>Editor Font Size ({fontSize()}px)</span>
            <input
              type="range"
              min="11"
              max="20"
              step="1"
              value={fontSize()}
              onInput={(e) => setFontSize(Number.parseInt(e.currentTarget.value, 10))}
            />
          </label>
        </div>

        <div style={{ display: 'flex', gap: '16px' }}>
          <label style={{ display: 'flex', 'align-items': 'center', gap: '6px', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={wordWrap()}
              onChange={(e) => setWordWrap(e.currentTarget.checked)}
            />
            Word wrap
          </label>
          <label style={{ display: 'flex', 'align-items': 'center', gap: '6px', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={lineNumbers()}
              onChange={(e) => setLineNumbers(e.currentTarget.checked)}
            />
            Line numbers
          </label>
        </div>

        <div style={{ display: 'grid', 'grid-template-columns': '1fr 2fr', gap: '10px' }}>
          <label style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
            <span>LaTeX Engine (WasmTeX)</span>
            <select
              value={latexEngine()}
              onChange={(e) => setLatexEngine(e.currentTarget.value as LatexEngineKind)}
              style={{ padding: '6px 8px', 'border-radius': '6px', border: '1px solid var(--border)', background: 'var(--bg-subtle)', color: 'var(--text)' }}
            >
              <option value="pdflatex">pdfLaTeX</option>
              <option value="xelatex">XeLaTeX</option>
              <option value="lualatex">LuaLaTeX</option>
            </select>
          </label>
          <label style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
            <span>WasmTeX Asset Base URL</span>
            <input
              type="text"
              placeholder="/"
              value={wasmtexAssetBaseUrl()}
              onInput={(e) => setWasmtexAssetBaseUrl(e.currentTarget.value)}
              style={{ padding: '6px 8px', 'border-radius': '6px', border: '1px solid var(--border)', background: 'var(--bg-subtle)', color: 'var(--text)' }}
            />
          </label>
        </div>

        <Show when={settingsStore.health()}>
          {(h) => (
            <div
              style={{
                padding: '10px',
                'border-radius': '6px',
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border)',
                'font-size': '12px',
                display: 'grid',
                'grid-template-columns': '1fr 1fr',
                gap: '6px',
              }}
            >
              <div>IndexedDB: <strong>{h().indexedDbOk ? 'Active' : 'Error'}</strong></div>
              <div>Persistent Storage: <strong>{h().persisted ? 'Granted' : 'Standard'}</strong></div>
              <div>Storage Used: <strong>{formatMb(h().usageBytes)}</strong></div>
              <div>WASM LaTeX: <strong>{h().latexEngineReady ? 'Loaded' : 'Not mounted'}</strong></div>
              <Show when={props.onExportBackup || props.onImportBackup}>
                <div style={{ 'grid-column': '1 / -1', display: 'flex', gap: '8px', 'margin-top': '6px' }}>
                  <Show when={props.onExportBackup}>
                    <button
                      type="button"
                      class="modal-btn secondary"
                      style={{ flex: 1, padding: '5px 8px', 'font-size': '12px' }}
                      onClick={props.onExportBackup}
                    >
                      Export Backup (.zip)
                    </button>
                  </Show>
                  <Show when={props.onImportBackup}>
                    <button
                      type="button"
                      class="modal-btn secondary"
                      style={{ flex: 1, padding: '5px 8px', 'font-size': '12px' }}
                      onClick={props.onImportBackup}
                    >
                      Import Backup (.zip)
                    </button>
                  </Show>
                </div>
              </Show>
            </div>
          )}
        </Show>

        <div style={{ display: 'flex', 'justify-content': 'space-between', 'padding-top': '8px', 'border-top': '1px solid var(--border)' }}>
          <button type="button" class="modal-btn secondary" onClick={() => void handleReset()}>
            Restore Defaults
          </button>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button type="button" class="modal-btn secondary" onClick={props.onClose}>
              Cancel
            </button>
            <button
              type="button"
              class="modal-btn primary"
              disabled={saving()}
              onClick={() => void handleSave()}
            >
              {saving() ? 'Saving…' : 'Save Settings'}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
