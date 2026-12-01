import React, { useEffect, useRef, useState } from 'react';
import {
  IconSun,
  IconMoon,
  IconMaximize,
  IconMinimize,
  IconKeyboard,
  IconSearch,
  IconPlus,
  IconChat,
  IconLogo,
} from './Icons';
import { KeyboardShortcutsModal } from './KeyboardShortcutsModal';
import { STORAGE_KEYS, readRawStored, removeStored, writeRawStored } from '../utils/storage';

const IS_MAC =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

interface TopBarProps {
  searchQuery: string;
  onSearchChange: (query: string) => void;
  onNewDocument: () => void;
  onSelectOverview: () => void;
  isChatOpen: boolean;
  onToggleChat: () => void;
  userName?: string;
  hasApiKey?: boolean;
  onOpenSettings?: () => void;
}

const TopBarInner: React.FC<TopBarProps> = ({
  searchQuery,
  onSearchChange,
  onNewDocument,
  onSelectOverview,
  isChatOpen,
  onToggleChat,
  userName = 'Researcher',
  hasApiKey = true,
  onOpenSettings,
}) => {
  const [isDark, setIsDark] = useState<boolean>(() => {
    // Same source of truth as the pre-paint script in index.html.
    const stored = readRawStored(STORAGE_KEYS.theme);
    if (stored) return stored === 'dark';
    if (window.matchMedia('(prefers-color-scheme: light)').matches) return false;
    return document.body.classList.contains('dark');
  });
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState<boolean>(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  // Local input state keeps typing at 60fps; propagate debounced to avoid
  // re-rendering the whole app (incl. PDF canvases) on every keystroke.
  const [localQuery, setLocalQuery] = useState(searchQuery);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setLocalQuery(searchQuery);
  }, [searchQuery]);

  const handleSearchInput = (value: string) => {
    setLocalQuery(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => onSearchChange(value), 150);
  };

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        const target = e.target as HTMLElement | null;
        // Never steal focus from an editable field (chat input, rename
        // inputs, note title, editor) — previously Ctrl+K inside any of
        // those yanked focus to search mid-typing.
        if (target && (target.closest('#liveEditor') || target.closest('input, textarea, [contenteditable="true"]'))) return;
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Invariant: body class and <meta name="color-scheme"> always match state.
  useEffect(() => {
    document.body.classList.toggle('dark', isDark);
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (meta) {
      const stored = readRawStored(STORAGE_KEYS.theme);
      meta.content = stored === 'light' || stored === 'dark' ? stored : 'light dark';
    }
  }, [isDark]);

  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  const toggleTheme = () => {
    const nextDark = !isDark;
    const target = nextDark ? 'dark' : 'light';
    const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const matchesSystem = nextDark === systemDark;
    if (matchesSystem) {
      removeStored(STORAGE_KEYS.theme);
    } else {
      writeRawStored(STORAGE_KEYS.theme, target);
    }
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (meta) {
      meta.content = matchesSystem ? 'light dark' : target;
    }
    setIsDark(nextDark);
  };

  const toggleFocus = () => {
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    } else {
      document.documentElement.requestFullscreen?.().catch(() => {});
    }
  };

  const displayName = userName.trim() || 'Researcher';
  const userInitial = displayName[0].toUpperCase();

  return (
    <>
      <header className="topbar">
        <div className="topbar-left">
          <div
            className="brand-text"
            role="button"
            tabIndex={0}
            aria-label="Go to workspace overview"
            onClick={onSelectOverview}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelectOverview();
              }
            }}
            style={{ display: 'flex', alignItems: 'center', gap: '8px' }}
          >
            <IconLogo size={28} />
            <strong style={{ fontSize: '18px' }}>Rsrch</strong>
          </div>
        </div>

        <div className="search-center">
          <div className="search-wrap minimal" onClick={() => searchInputRef.current?.focus()}>
            <IconSearch size={14} className="search-icon" />
            <input
              id="globalSearch"
              ref={searchInputRef}
              type="text"
              placeholder="Search documents…"
              aria-label="Search documents"
              value={localQuery}
              onChange={(e) => handleSearchInput(e.target.value)}
            />
            <kbd className="search-kbd">{IS_MAC ? '⌘K' : 'Ctrl K'}</kbd>
          </div>
        </div>

        <div className="topbar-right">
          <button
            className="pill-btn add-btn"
            id="newDocTopBtn"
            onClick={onNewDocument}
            type="button"
          >
            <IconPlus size={12} />
            <span>New document</span>
          </button>
          <div className="vdiv" />
          <button
            className="icon-btn"
            id="shortcutsBtn"
            title="Keyboard shortcuts"
            aria-label="Keyboard shortcuts"
            onClick={() => setIsShortcutsOpen(true)}
            type="button"
          >
            <IconKeyboard size={15} />
          </button>
          <button
            className={`icon-btn ${isChatOpen ? 'active' : ''}`}
            id="chatBtn"
            title="Toggle Chat"
            aria-label={isChatOpen ? 'Close Chat panel' : 'Open Chat panel'}
            aria-pressed={isChatOpen}
            onClick={onToggleChat}
            type="button"
          >
            <IconChat size={15} />
          </button>
          <button
            className="icon-btn"
            id="themeBtn"
            title={isDark ? 'Light mode' : 'Dark mode'}
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            onClick={toggleTheme}
            type="button"
          >
            {isDark ? <IconSun size={15} /> : <IconMoon size={15} />}
          </button>
          <button
            className="icon-btn"
            id="focusBtn"
            title={isFullscreen ? 'Exit focus mode' : 'Focus mode'}
            aria-label={isFullscreen ? 'Exit focus mode' : 'Enter focus mode'}
            onClick={toggleFocus}
            type="button"
          >
            {isFullscreen ? <IconMinimize size={15} /> : <IconMaximize size={15} />}
          </button>
          <button
            className="user user-btn"
            id="userProfileBtn"
            title="Profile & Settings"
            onClick={onOpenSettings}
            type="button"
          >
            <div className="avatar-wrap" style={{ position: 'relative', display: 'inline-flex' }}>
              <div className="avatar">{userInitial}</div>
              {!hasApiKey && (
                <span className="user-warning-dot" title="API Key not configured" />
              )}
            </div>
            <span>{displayName}</span>
          </button>
        </div>
      </header>

      <KeyboardShortcutsModal
        isOpen={isShortcutsOpen}
        onClose={() => setIsShortcutsOpen(false)}
      />
    </>
  );
};

export const TopBar: React.FC<TopBarProps> = React.memo(TopBarInner);
