import React, { useState, useEffect, useRef, useMemo } from 'react';
import type { AppSettings } from '../types';
import { DEFAULT_SETTINGS, GEMINI_MODELS } from '../config/defaults';
import { api } from '../services/api';
import { Modal } from './Modal';
import { ConfirmModal } from './Modals';
import {
  IconSettings,
  IconKey,
  IconSparkles,
  IconEye,
  IconEyeOff,
  IconSliders,
  IconCheck,
  IconUser,
} from './Icons';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AppSettings;
  onSaveSettings: (updated: Partial<AppSettings>) => Promise<void>;
  isFirstRun?: boolean;
}

type SettingsTab = 'profile' | 'ai' | 'editor' | 'system';

interface HealthStatus {
  status: string;
  version: string;
  tectonic_available: boolean;
  db_ok: boolean;
  default_model?: string;
}

function checkLocalStorageAvailable(): boolean {
  try {
    const key = '__rsrch_storage_test__';
    localStorage.setItem(key, '1');
    localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  settings,
  onSaveSettings,
  isFirstRun = false,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>(
    isFirstRun && !settings.gemini_api_key_set ? 'ai' : 'profile'
  );

  // Form states
  const [userName, setUserName] = useState(settings.user_name || DEFAULT_SETTINGS.user_name);
  const [userAffiliation, setUserAffiliation] = useState(settings.user_affiliation || DEFAULT_SETTINGS.user_affiliation);
  const [geminiModel, setGeminiModel] = useState(
    () => settings.gemini_model || DEFAULT_SETTINGS.gemini_model
  );
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);
  const [aiTemperature, setAiTemperature] = useState(settings.ai_temperature ?? DEFAULT_SETTINGS.ai_temperature);
  const [aiPersona, setAiPersona] = useState(settings.ai_persona || DEFAULT_SETTINGS.ai_persona);
  const [autoCompileDelay, setAutoCompileDelay] = useState(settings.auto_compile_delay ?? DEFAULT_SETTINGS.auto_compile_delay);
  const [editorFontSize, setEditorFontSize] = useState(settings.editor_font_size ?? DEFAULT_SETTINGS.editor_font_size);
  const [editorWordWrap, setEditorWordWrap] = useState(settings.editor_word_wrap ?? DEFAULT_SETTINGS.editor_word_wrap);
  const [editorLineNumbers, setEditorLineNumbers] = useState(settings.editor_line_numbers ?? DEFAULT_SETTINGS.editor_line_numbers);

  // Status states
  const [isTestingKey, setIsTestingKey] = useState(false);
  const [testResult, setTestResult] = useState<{ valid: boolean; message: string } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [storageOk, setStorageOk] = useState<boolean>(() => checkLocalStorageAvailable());

  const saveSuccessTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const modelOptions = useMemo(() => {
    const base: { id: string; name: string; desc: string }[] = [...GEMINI_MODELS];
    const configured = settings.gemini_model?.trim();
    if (configured && !base.some((m) => m.id === configured)) {
      base.unshift({
        id: configured,
        name: configured,
        desc: 'Configured on backend',
      });
    }
    return base;
  }, [settings.gemini_model]);

  const isPresetModel = modelOptions.some((m) => m.id === geminiModel);

  const applyPreferencesToForm = (src: AppSettings) => {
    setUserName(src.user_name || DEFAULT_SETTINGS.user_name);
    setUserAffiliation(src.user_affiliation || DEFAULT_SETTINGS.user_affiliation);
    setGeminiModel(src.gemini_model || DEFAULT_SETTINGS.gemini_model);
    setAiTemperature(src.ai_temperature ?? DEFAULT_SETTINGS.ai_temperature);
    setAiPersona(src.ai_persona || DEFAULT_SETTINGS.ai_persona);
    setAutoCompileDelay(src.auto_compile_delay ?? DEFAULT_SETTINGS.auto_compile_delay);
    setEditorFontSize(src.editor_font_size ?? DEFAULT_SETTINGS.editor_font_size);
    setEditorWordWrap(src.editor_word_wrap ?? DEFAULT_SETTINGS.editor_word_wrap);
    setEditorLineNumbers(src.editor_line_numbers ?? DEFAULT_SETTINGS.editor_line_numbers);
  };

  useEffect(() => {
    if (!isOpen) {
      if (saveSuccessTimerRef.current) {
        clearTimeout(saveSuccessTimerRef.current);
        saveSuccessTimerRef.current = null;
      }
      return;
    }

    applyPreferencesToForm(settings);
    setApiKeyInput('');
    setTestResult(null);
    setSaveSuccess(false);
    setSaveError(null);
    setConfirmResetOpen(false);
    setStorageOk(checkLocalStorageAvailable());
    if (isFirstRun && !settings.gemini_api_key_set) {
      setActiveTab('ai');
    }

    let cancelled = false;
    setHealthLoading(true);
    setHealthError(null);
    api
      .getHealth()
      .then((res) => {
        if (!cancelled) setHealth(res);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setHealth(null);
          setHealthError(err instanceof Error ? err.message : 'Unable to reach backend');
        }
      })
      .finally(() => {
        if (!cancelled) setHealthLoading(false);
      });

    return () => {
      cancelled = true;
      if (saveSuccessTimerRef.current) {
        clearTimeout(saveSuccessTimerRef.current);
        saveSuccessTimerRef.current = null;
      }
    };
  }, [isOpen, settings, isFirstRun]);

  const handleTestKey = async () => {
    setIsTestingKey(true);
    setTestResult(null);
    try {
      const res = await api.testApiKey(apiKeyInput.trim() || undefined);
      if (res.valid) {
        setTestResult({ valid: true, message: 'Valid key — ready for AI assistance!' });
      } else {
        setTestResult({ valid: false, message: res.error || 'Invalid API key or network error.' });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Connection failed.';
      setTestResult({ valid: false, message: msg });
    } finally {
      setIsTestingKey(false);
    }
  };

  const handleSave = async () => {
    setIsSaving(true);
    setSaveError(null);
    try {
      const payload: Partial<AppSettings> = {
        user_name: userName.trim() || DEFAULT_SETTINGS.user_name,
        user_affiliation: userAffiliation.trim(),
        gemini_model: geminiModel.trim() || DEFAULT_SETTINGS.gemini_model,
        ai_temperature: Number(aiTemperature),
        ai_persona: aiPersona,
        auto_compile_delay: Number(autoCompileDelay),
        editor_font_size: Number(editorFontSize),
        editor_word_wrap: editorWordWrap,
        editor_line_numbers: editorLineNumbers,
      };

      if (apiKeyInput.trim()) {
        payload.gemini_api_key = apiKeyInput.trim();
      }

      await onSaveSettings(payload);
      setSaveSuccess(true);
      if (saveSuccessTimerRef.current) clearTimeout(saveSuccessTimerRef.current);
      saveSuccessTimerRef.current = setTimeout(() => {
        saveSuccessTimerRef.current = null;
        setSaveSuccess(false);
        onClose();
      }, 650);
    } catch (err: unknown) {
      console.error('Failed to save settings:', err);
      const msg = err instanceof Error ? err.message : 'Failed to save settings to server.';
      setSaveError(msg);
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmReset = async () => {
    setConfirmResetOpen(false);
    applyPreferencesToForm(DEFAULT_SETTINGS);
    setIsSaving(true);
    setSaveError(null);
    try {
      await onSaveSettings({
        user_name: DEFAULT_SETTINGS.user_name,
        user_affiliation: DEFAULT_SETTINGS.user_affiliation,
        gemini_model: DEFAULT_SETTINGS.gemini_model,
        ai_temperature: DEFAULT_SETTINGS.ai_temperature,
        ai_persona: DEFAULT_SETTINGS.ai_persona,
        auto_compile_delay: DEFAULT_SETTINGS.auto_compile_delay,
        editor_font_size: DEFAULT_SETTINGS.editor_font_size,
        editor_word_wrap: DEFAULT_SETTINGS.editor_word_wrap,
        editor_line_numbers: DEFAULT_SETTINGS.editor_line_numbers,
      });
      setSaveSuccess(true);
      if (saveSuccessTimerRef.current) clearTimeout(saveSuccessTimerRef.current);
      saveSuccessTimerRef.current = setTimeout(() => {
        saveSuccessTimerRef.current = null;
        setSaveSuccess(false);
      }, 1500);
    } catch (err: unknown) {
      console.error('Failed to reset settings:', err);
      const msg = err instanceof Error ? err.message : 'Failed to reset settings on server.';
      setSaveError(msg);
    } finally {
      setIsSaving(false);
    }
  };

  const modalTitle = (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
      <span>Settings</span>
      {isFirstRun && <span className="first-run-pill">First-Run Setup</span>}
    </span>
  );

  const modalFooter = (
    <div
      className="modal-actions"
      style={{
        padding: '12px 18px',
        borderTop: '1px solid var(--border-subtle)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
      }}
    >
      <div style={{ flex: 1, minWidth: 0, marginRight: '12px' }}>
        {saveError && (
          <span style={{ fontSize: '12px', color: 'var(--danger)', display: 'inline-block' }}>
            ✕ {saveError}
          </span>
        )}
      </div>
      <div style={{ display: 'flex', gap: '8px' }}>
        <button className="modal-btn secondary" onClick={onClose} type="button">
          Cancel
        </button>
        <button
          className={`modal-btn primary ${saveSuccess ? 'is-saved' : ''}`}
          onClick={handleSave}
          disabled={isSaving}
          type="button"
        >
          {isSaving ? (
            'Saving...'
          ) : saveSuccess ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <IconCheck size={12} /> Saved
            </span>
          ) : (
            'Save Settings'
          )}
        </button>
      </div>
    </div>
  );

  return (
    <>
      <Modal
        open={isOpen}
        onClose={onClose}
        title={modalTitle}
        ariaLabel="Settings"
        cardClassName="modal-settings"
        rawBody
        footer={modalFooter}
      >
        {isFirstRun && !settings.gemini_api_key_set && !apiKeyInput && (
          <div className="settings-welcome-banner">
            <div className="settings-welcome-title">Welcome to Rsrch</div>
            <div className="settings-welcome-sub">
              Personalize your research environment and connect your Gemini API Key for intelligent paper chats, mathematical analysis, and automated LaTeX compile.
            </div>
          </div>
        )}

        <div className="settings-shell">
          {/* Navigation Sidebar */}
          <nav className="settings-nav" role="tablist" aria-label="Settings Categories" aria-orientation="vertical">
            <button
              id="settings-tab-profile"
              role="tab"
              aria-selected={activeTab === 'profile'}
              aria-controls="settings-panel-profile"
              className={`settings-nav-item ${activeTab === 'profile' ? 'active' : ''}`}
              onClick={() => setActiveTab('profile')}
              type="button"
            >
              <IconUser size={14} className="settings-nav-icon" />
              <span className="settings-nav-label">Profile & Identity</span>
            </button>
            <button
              id="settings-tab-ai"
              role="tab"
              aria-selected={activeTab === 'ai'}
              aria-controls="settings-panel-ai"
              className={`settings-nav-item ${activeTab === 'ai' ? 'active' : ''}`}
              onClick={() => setActiveTab('ai')}
              type="button"
            >
              <IconSparkles size={14} className="settings-nav-icon" />
              <span className="settings-nav-label">AI & Model</span>
              {!settings.gemini_api_key_set && !apiKeyInput && (
                <span className="settings-nav-badge warning">Required</span>
              )}
            </button>
            <button
              id="settings-tab-editor"
              role="tab"
              aria-selected={activeTab === 'editor'}
              aria-controls="settings-panel-editor"
              className={`settings-nav-item ${activeTab === 'editor' ? 'active' : ''}`}
              onClick={() => setActiveTab('editor')}
              type="button"
            >
              <IconSliders size={14} className="settings-nav-icon" />
              <span className="settings-nav-label">Editor & LaTeX</span>
            </button>
            <button
              id="settings-tab-system"
              role="tab"
              aria-selected={activeTab === 'system'}
              aria-controls="settings-panel-system"
              className={`settings-nav-item ${activeTab === 'system' ? 'active' : ''}`}
              onClick={() => setActiveTab('system')}
              type="button"
            >
              <IconSettings size={14} className="settings-nav-icon" />
              <span className="settings-nav-label">About & System</span>
            </button>
          </nav>

          {/* Tab Content Panel */}
          <div className="settings-content">
            {activeTab === 'profile' && (
              <div
                id="settings-panel-profile"
                role="tabpanel"
                aria-labelledby="settings-tab-profile"
                className="settings-panel animate-fade"
              >
                <div className="settings-section-title">Researcher Profile</div>
                <p className="settings-section-desc">
                  This identity is reflected on the top bar, notes, and informs the AI assistant of who it is collaborating with.
                </p>

                <div className="settings-field">
                  <label className="modal-label" htmlFor="settingsName">
                    Display Name
                  </label>
                  <input
                    id="settingsName"
                    className="modal-input"
                    value={userName}
                    onChange={(e) => setUserName(e.target.value)}
                    placeholder="Enter name"
                    maxLength={60}
                  />
                  <div className="settings-hint">Used for your avatar initial and personal greeting.</div>
                </div>

                <div className="settings-field">
                  <label className="modal-label" htmlFor="settingsAffiliation">
                    Research Field / Affiliation
                  </label>
                  <input
                    id="settingsAffiliation"
                    className="modal-input"
                    value={userAffiliation}
                    onChange={(e) => setUserAffiliation(e.target.value)}
                    placeholder="Enter affiliation"
                    maxLength={100}
                  />
                  <div className="settings-hint">Helps the AI adapt terminology and context to your field of study.</div>
                </div>

                <div className="settings-field">
                  <span className="modal-label">Avatar Preview</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '6px' }}>
                    <div className="avatar" style={{ width: '38px', height: '38px', fontSize: '16px' }}>
                      {(userName.trim()[0] || 'R').toUpperCase()}
                    </div>
                    <div>
                      <div style={{ fontSize: '13.5px', fontWeight: 600 }}>{userName.trim() || 'Researcher'}</div>
                      <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                        {userAffiliation.trim() || 'Independent Researcher'}
                      </div>
                    </div>
                  </div>
                </div>

                {isFirstRun && !settings.gemini_api_key_set && (
                  <div style={{ marginTop: '16px', display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="modal-btn secondary"
                      onClick={() => setActiveTab('ai')}
                      style={{ fontSize: '12.5px' }}
                    >
                      Next: Configure AI & API Key →
                    </button>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'ai' && (
              <div
                id="settings-panel-ai"
                role="tabpanel"
                aria-labelledby="settings-tab-ai"
                className="settings-panel animate-fade"
              >
                <div className="settings-section-title">Google Gemini AI Configuration</div>
                <p className="settings-section-desc">
                  Rsrch uses Google Gemini to read papers, derive equations, and synthesize notes.
                </p>

                <div className="settings-field">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                    <label className="modal-label" htmlFor="settingsApiKey" style={{ margin: 0 }}>
                      Gemini API Key
                    </label>
                    <a
                      href="https://aistudio.google.com/app/apikey"
                      target="_blank"
                      rel="noreferrer"
                      className="settings-link"
                    >
                      Get API key on Google AI Studio ↗
                    </a>
                  </div>

                  <div className="api-key-input-row">
                    <div className="api-key-input-wrap">
                      <IconKey size={14} className="api-key-icon" />
                      <input
                        id="settingsApiKey"
                        className="modal-input with-left-icon with-right-icon"
                        type={showApiKey ? 'text' : 'password'}
                        value={apiKeyInput}
                        onChange={(e) => {
                          setApiKeyInput(e.target.value);
                          setTestResult(null);
                        }}
                        placeholder={
                          settings.gemini_api_key_set
                            ? 'Enter new API key'
                            : 'Enter API key'
                        }
                      />
                      <button
                        type="button"
                        className="icon-btn-text"
                        onClick={() => setShowApiKey(!showApiKey)}
                        title={showApiKey ? 'Hide key' : 'Show key'}
                        aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
                      >
                        {showApiKey ? <IconEyeOff size={14} /> : <IconEye size={14} />}
                      </button>
                    </div>

                    <button
                      type="button"
                      className="modal-btn secondary"
                      onClick={handleTestKey}
                      disabled={isTestingKey || (!apiKeyInput.trim() && !settings.gemini_api_key_set)}
                    >
                      {isTestingKey ? 'Verifying...' : 'Test Key'}
                    </button>
                  </div>

                  {testResult && (
                    <div className={`key-test-feedback ${testResult.valid ? 'success' : 'error'}`}>
                      {testResult.valid ? '✓ ' : '✕ '} {testResult.message}
                    </div>
                  )}

                  {!testResult && settings.gemini_api_key_set && !apiKeyInput && (
                    <div className="key-test-feedback success">
                      ✓ API key is saved and active on this device.
                    </div>
                  )}
                </div>

                <div className="settings-field">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                    <span id="settingsModelLabel" className="modal-label" style={{ margin: 0 }}>Model Selection</span>
                    <span style={{ fontSize: '11px', color: 'var(--success)', fontWeight: 600 }}>Free Tier Supported</span>
                  </div>
                  <div className="model-radio-list" role="radiogroup" aria-labelledby="settingsModelLabel">
                    {modelOptions.map((m) => (
                      <label
                        key={m.id}
                        className={`model-card-option ${geminiModel === m.id ? 'selected' : ''}`}
                      >
                        <input
                          type="radio"
                          name="geminiModel"
                          value={m.id}
                          checked={geminiModel === m.id}
                          onChange={() => setGeminiModel(m.id)}
                        />
                        <div className="model-card-body">
                          <div className="model-card-name">{m.name}</div>
                          <div className="model-card-desc">{m.desc}</div>
                        </div>
                      </label>
                    ))}
                  </div>
                  <div style={{ marginTop: '8px' }}>
                    <label className="modal-label" htmlFor="settingsCustomModel" style={{ fontSize: '11.5px', marginBottom: '4px' }}>
                      Or enter custom model ID
                    </label>
                    <input
                      id="settingsCustomModel"
                      className="modal-input"
                      value={isPresetModel ? '' : geminiModel}
                      onChange={(e) => {
                        const val = e.target.value;
                        setGeminiModel(val || DEFAULT_SETTINGS.gemini_model);
                      }}
                      placeholder="e.g. gemini-2.5-pro"
                      maxLength={100}
                    />
                  </div>
                </div>

                <div className="settings-field">
                  <label className="modal-label" htmlFor="settingsPersona">
                    Research Assistant Persona
                  </label>
                  <select
                    id="settingsPersona"
                    className="modal-input modal-select"
                    value={aiPersona}
                    onChange={(e) => setAiPersona(e.target.value)}
                  >
                    <option value="academic">Academic & Rigorous (Standard research citations & math)</option>
                    <option value="concise">Concise & Direct (Brief bullets, high-density answers)</option>
                    <option value="pedagogical">Explanatory & Pedagogical (Step-by-step mathematical proofs)</option>
                  </select>
                </div>

                <div className="settings-field">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <label className="modal-label" htmlFor="settingsTemperature" style={{ margin: 0 }}>
                      Creativity & Temperature: {aiTemperature}
                    </label>
                    <span style={{ fontSize: '11px', color: 'var(--text-tertiary)' }}>
                      {aiTemperature < 0.4 ? 'Deterministic & Precise' : aiTemperature > 0.8 ? 'Creative & Exploratory' : 'Balanced Analysis'}
                    </span>
                  </div>
                  <input
                    id="settingsTemperature"
                    type="range"
                    min="0"
                    max="2"
                    step="0.1"
                    value={aiTemperature}
                    onChange={(e) => setAiTemperature(parseFloat(e.target.value))}
                    style={{ width: '100%', marginTop: '8px' }}
                  />
                </div>
              </div>
            )}

            {activeTab === 'editor' && (
              <div
                id="settings-panel-editor"
                role="tabpanel"
                aria-labelledby="settings-tab-editor"
                className="settings-panel animate-fade"
              >
                <div className="settings-section-title">Editor & LaTeX Preferences</div>
                <p className="settings-section-desc">
                  Customize LaTeX compilation behavior, typography, and editor layout.
                </p>

                <div className="settings-field">
                  <label className="modal-label" htmlFor="settingsCompileDelay">
                    LaTeX Auto-Compile Delay
                  </label>
                  <select
                    id="settingsCompileDelay"
                    className="modal-input modal-select"
                    value={autoCompileDelay}
                    onChange={(e) => setAutoCompileDelay(parseInt(e.target.value, 10))}
                  >
                    <option value={800}>Fast (800ms after typing)</option>
                    <option value={1500}>Balanced (1.5 seconds) — Recommended</option>
                    <option value={3000}>Relaxed (3 seconds)</option>
                    <option value={0}>Manual Only (Compile on Ctrl+S / Save button)</option>
                  </select>
                  <div className="settings-hint">
                    Controls how quickly Tectonic compiles LaTeX documents in the background after edits.
                  </div>
                </div>

                <div className="settings-field">
                  <span id="settingsFontSizeLabel" className="modal-label">
                    Editor Font Size: {editorFontSize}px
                  </span>
                  <div className="font-size-picker" role="group" aria-labelledby="settingsFontSizeLabel">
                    {[12, 13, 14, 15, 16].map((size) => (
                      <button
                        key={size}
                        type="button"
                        className={`size-btn ${editorFontSize === size ? 'active' : ''}`}
                        aria-pressed={editorFontSize === size}
                        onClick={() => setEditorFontSize(size)}
                      >
                        {size}px
                      </button>
                    ))}
                  </div>
                  <div className="settings-hint">Applies to both CodeMirror LaTeX editor and Markdown Notes editor.</div>
                </div>

                <div className="settings-field">
                  <span className="modal-label">Editor Features</span>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '4px' }}>
                    <label className="settings-toggle-label">
                      <input
                        type="checkbox"
                        checked={editorLineNumbers}
                        onChange={(e) => setEditorLineNumbers(e.target.checked)}
                      />
                      <span>Show line numbers in LaTeX code editor</span>
                    </label>

                    <label className="settings-toggle-label">
                      <input
                        type="checkbox"
                        checked={editorWordWrap}
                        onChange={(e) => setEditorWordWrap(e.target.checked)}
                      />
                      <span>Soft word wrapping for long paragraphs</span>
                    </label>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'system' && (
              <div
                id="settings-panel-system"
                role="tabpanel"
                aria-labelledby="settings-tab-system"
                className="settings-panel animate-fade"
              >
                <div className="settings-section-title">About Rsrch</div>
                <p className="settings-section-desc">
                  Local-first AI research and document workspace.
                </p>

                <div className="system-info-card">
                  <div className="system-info-row">
                    <span className="system-info-label">Backend Version</span>
                    <span className="system-info-val">
                      {healthLoading
                        ? 'Checking...'
                        : health
                          ? `Rsrch v${health.version}`
                          : healthError
                            ? 'Unavailable'
                            : 'Unknown'}
                    </span>
                  </div>
                  <div className="system-info-row">
                    <span className="system-info-label">LaTeX Compiler (Tectonic)</span>
                    <span className="system-info-val">
                      {healthLoading
                        ? 'Checking...'
                        : health
                          ? health.tectonic_available
                            ? 'Available'
                            : 'Not installed'
                          : 'Unavailable'}
                    </span>
                  </div>
                  <div className="system-info-row">
                    <span className="system-info-label">Database</span>
                    <span className="system-info-val">
                      {healthLoading
                        ? 'Checking...'
                        : health
                          ? health.db_ok
                            ? 'Connected'
                            : 'Error'
                          : 'Unavailable'}
                    </span>
                  </div>
                  <div className="system-info-row">
                    <span className="system-info-label">PDF Viewer Engine</span>
                    <span className="system-info-val">EmbedPDF (PDFium WASM)</span>
                  </div>
                  <div className="system-info-row">
                    <span className="system-info-label">Local Storage</span>
                    <span className="system-info-val">
                      {storageOk ? 'Available' : 'Unavailable (blocked)'}
                    </span>
                  </div>
                </div>

                {healthError && (
                  <div className="key-test-feedback error" style={{ marginTop: '8px' }}>
                    ✕ Backend health check failed: {healthError}
                  </div>
                )}

                <div className="settings-field" style={{ marginTop: '20px' }}>
                  <span className="modal-label">Data & Reset</span>
                  <div style={{ display: 'flex', gap: '10px' }}>
                    <button
                      type="button"
                      className="modal-btn secondary"
                      onClick={() => setConfirmResetOpen(true)}
                      disabled={isSaving}
                    >
                      Restore Default Preferences
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </Modal>

      <ConfirmModal
        open={confirmResetOpen}
        title="Restore Default Preferences"
        message="Reset preferences to defaults and save immediately? Workspaces, documents, and your API key will not be affected."
        confirmLabel="Restore Defaults"
        onCancel={() => setConfirmResetOpen(false)}
        onConfirm={() => void handleConfirmReset()}
      />
    </>
  );
};
