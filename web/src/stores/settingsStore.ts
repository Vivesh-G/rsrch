import { createRoot, createSignal } from 'solid-js';
import { createStore } from 'solid-js/store';
import type { ClientStorageDriver } from '../core/storageDriver';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type StorageHealth,
} from '../core/types';
import { getDriver } from './driver';

export type ThemeMode = 'light' | 'dark';

const THEME_STORAGE_KEY = 'rsrch-theme';

function readInitialTheme(): ThemeMode {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'light' || saved === 'dark') return saved;
    }
    if (typeof document !== 'undefined') {
      const attr = document.documentElement.getAttribute('data-theme');
      if (attr === 'light' || attr === 'dark') return attr;
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
  return 'dark';
}

function applyThemeToDom(mode: ThemeMode): void {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', mode);
    document.body?.classList.toggle('dark', mode === 'dark');
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(THEME_STORAGE_KEY, mode);
    }
  } catch {
    // Ignore storage errors
  }
}

export function createSettingsStore(driverFn: () => ClientStorageDriver = getDriver) {
  return createRoot(() => {
    const [settings, setSettings] = createStore<AppSettings>({ ...DEFAULT_APP_SETTINGS });
    const [health, setHealth] = createSignal<StorageHealth | null>(null);
    const [theme, setThemeSignal] = createSignal<ThemeMode>(readInitialTheme());
    const [loading, setLoading] = createSignal(false);

    const loadSettings = async () => {
      setLoading(true);
      try {
        const loaded = await driverFn().getSettings();
        setSettings(loaded);
      } finally {
        setLoading(false);
      }
    };

    const updateSettings = async (patch: Partial<AppSettings>) => {
      const saved = await driverFn().saveSettings(patch);
      setSettings(saved);
      return saved;
    };

    const resetPreferences = async () => {
      const { geminiApiKey: _keep, ...defaultsWithoutKey } = DEFAULT_APP_SETTINGS;
      void _keep;
      const saved = await driverFn().saveSettings({
        ...defaultsWithoutKey,
        geminiApiKey: settings.geminiApiKey,
      });
      setSettings(saved);
      return saved;
    };

    const refreshHealth = async () => {
      const h = await driverFn().getHealth();
      setHealth(h);
      return h;
    };

    const setTheme = (mode: ThemeMode) => {
      setThemeSignal(mode);
      applyThemeToDom(mode);
    };

    const toggleTheme = () => {
      setTheme(theme() === 'dark' ? 'light' : 'dark');
    };

    const testApiKey = (apiKey?: string, model?: string) =>
      driverFn().testApiKey(apiKey ?? settings.geminiApiKey, model ?? settings.geminiModel);

    const exportBackup = () => driverFn().exportBackup();

    const importBackup = async (zipBytes: Uint8Array) => {
      const summary = await driverFn().importBackup(zipBytes);
      await loadSettings();
      return summary;
    };

    return {
      settings,
      health,
      theme,
      loading,
      loadSettings,
      updateSettings,
      resetPreferences,
      refreshHealth,
      setTheme,
      toggleTheme,
      testApiKey,
      exportBackup,
      importBackup,
    };
  });
}

export const settingsStore = createSettingsStore();
