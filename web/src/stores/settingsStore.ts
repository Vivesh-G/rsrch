import { createRoot, createSignal } from 'solid-js';
import { createStore } from 'solid-js/store';
import type { ClientStorageDriver } from '../core/storageDriver';
import { DEFAULT_APP_SETTINGS, type AppSettings, type StorageHealth } from '../core/types';
import { getDriver } from './driver';

export type ThemeMode = 'light' | 'dark';
const THEME_KEY = 'rsrch-theme';

function readInitialTheme(): ThemeMode {
  try {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(THEME_KEY) : null;
    if (saved === 'light' || saved === 'dark') return saved;
    const attr = typeof document !== 'undefined' ? document.documentElement.getAttribute('data-theme') : null;
    if (attr === 'light' || attr === 'dark') return attr;
  } catch {}
  return 'dark';
}

export function createSettingsStore(driverFn: () => ClientStorageDriver = getDriver) {
  return createRoot(() => {
    const [settings, setSettings] = createStore<AppSettings>({ ...DEFAULT_APP_SETTINGS });
    const [health, setHealth] = createSignal<StorageHealth | null>(null);
    const [theme, setThemeSignal] = createSignal<ThemeMode>(readInitialTheme());
    const [loading, setLoading] = createSignal(false);

    const loadSettings = async () => {
      setLoading(true);
      try { setSettings(await driverFn().getSettings()); } finally { setLoading(false); }
    };

    const updateSettings = async (patch: Partial<AppSettings>) => {
      const saved = await driverFn().saveSettings(patch);
      setSettings(saved);
      return saved;
    };

    const resetPreferences = async () => {
      const { geminiApiKey: _, ...defaults } = DEFAULT_APP_SETTINGS;
      void _;
      return updateSettings({ ...defaults, geminiApiKey: settings.geminiApiKey });
    };

    const refreshHealth = async () => {
      const h = await driverFn().getHealth();
      setHealth(h);
      return h;
    };

    const setTheme = (mode: ThemeMode) => {
      setThemeSignal(mode);
      if (typeof document !== 'undefined') {
        document.documentElement.setAttribute('data-theme', mode);
        document.body?.classList.toggle('dark', mode === 'dark');
      }
      try { if (typeof localStorage !== 'undefined') localStorage.setItem(THEME_KEY, mode); } catch {}
    };

    const toggleTheme = () => setTheme(theme() === 'dark' ? 'light' : 'dark');
    const testApiKey = (apiKey?: string, model?: string) =>
      driverFn().testApiKey(apiKey ?? settings.geminiApiKey, model ?? settings.geminiModel);
    const exportBackup = () => driverFn().exportBackup();
    const importBackup = async (zipBytes: Uint8Array) => {
      const summary = await driverFn().importBackup(zipBytes);
      await loadSettings();
      return summary;
    };

    return {
      settings, health, theme, loading, loadSettings, updateSettings, resetPreferences,
      refreshHealth, setTheme, toggleTheme, testApiKey, exportBackup, importBackup,
    };
  });
}

export const settingsStore = createSettingsStore();
