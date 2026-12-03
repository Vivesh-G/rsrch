import { createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import { layoutStore, settingsStore, workspacesStore } from '../stores';
import { emitAppEvent } from './events';
import {
  IconChat, IconKeyboard, IconLogo, IconMaximize, IconMinimize,
  IconMoon, IconPlus, IconSearch, IconSun,
} from './Icons';

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

export interface TopBarProps {
  onNewDocument: () => void;
  onSelectOverview: () => void;
  onOpenSettings: () => void;
  onOpenShortcuts: () => void;
}

export function TopBar(props: TopBarProps) {
  let searchInputRef: HTMLInputElement | undefined;
  const [isFullscreen, setIsFullscreen] = createSignal(false);

  onMount(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        if ((e.target as HTMLElement | null)?.closest('input, textarea, [contenteditable="true"]')) return;
        e.preventDefault();
        searchInputRef?.focus();
      }
    };
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('fullscreenchange', onFsChange);
    onCleanup(() => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('fullscreenchange', onFsChange);
    });
  });

  const toggleFocus = () => {
    (document.fullscreenElement
      ? document.exitFullscreen?.()
      : document.documentElement.requestFullscreen?.()
    )?.catch(() => {});
  };

  const displayName = () => settingsStore.settings.userName.trim() || 'Researcher';
  const isDark = () => settingsStore.theme() === 'dark';

  return (
    <header class="topbar">
      <div class="topbar-left">
        <div
          class="brand-text" role="button" tabIndex={0} aria-label="Go to workspace overview"
          onClick={props.onSelectOverview}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); props.onSelectOverview(); } }}
        >
          <IconLogo size={28} />
          <strong>Rsrch</strong>
        </div>
      </div>

      <div class="search-center">
        <div class="search-wrap minimal" onClick={() => searchInputRef?.focus()}>
          <IconSearch size={14} class="search-icon" />
          <input
            id="globalSearch" ref={searchInputRef} type="text"
            placeholder="Search documents…" aria-label="Search documents"
            value={workspacesStore.searchQuery()}
            onInput={(e) => void workspacesStore.setSearchQuery(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') void workspacesStore.setSearchQuery(''); }}
          />
          <kbd class="search-kbd">{IS_MAC ? '⌘K' : 'Ctrl K'}</kbd>
        </div>

        <Show when={workspacesStore.searchQuery().trim().length > 0}>
          <div role="listbox" class="search-dropdown">
            <Show
              when={workspacesStore.searchHits().length > 0}
              fallback={<div class="muted-sm pad-10">No matching documents or passages.</div>}
            >
              <For each={workspacesStore.searchHits()}>
                {(hit) => (
                  <button
                    type="button" role="option" class="search-hit-btn"
                    onClick={() => {
                      workspacesStore.setActiveWorkspaceId(hit.workspaceId);
                      workspacesStore.setActiveDocId(hit.docId);
                      layoutStore.openPanel('viewer');
                      if (hit.page) {
                        setTimeout(() => emitAppEvent('jump-to-page', { docId: hit.docId, page: hit.page! }), 100);
                      }
                      void workspacesStore.setSearchQuery('');
                    }}
                  >
                    <div class="fw-600">
                      {hit.title}
                      <Show when={hit.page}><span class="muted-inline"> · p. {hit.page}</span></Show>
                    </div>
                    <div class="search-hit-snippet">{hit.snippet}</div>
                  </button>
                )}
              </For>
            </Show>
          </div>
        </Show>
      </div>

      <div class="topbar-right">
        <button class="pill-btn add-btn" id="newDocTopBtn" onClick={props.onNewDocument} type="button">
          <IconPlus size={12} /><span>New document</span>
        </button>
        <div class="vdiv" />
        <button class="icon-btn" id="shortcutsBtn" title="Keyboard shortcuts" aria-label="Keyboard shortcuts" onClick={props.onOpenShortcuts} type="button">
          <IconKeyboard size={15} />
        </button>
        <button
          class={`icon-btn ${layoutStore.isPanelOpen('chat') ? 'active' : ''}`} id="chatBtn"
          title="Toggle Chat" aria-label="Toggle Chat panel" aria-pressed={layoutStore.isPanelOpen('chat')}
          onClick={() => layoutStore.togglePanel('chat')} type="button"
        >
          <IconChat size={15} />
        </button>
        <button
          class="icon-btn" id="themeBtn"
          title={isDark() ? 'Light mode' : 'Dark mode'}
          aria-label={isDark() ? 'Switch to light mode' : 'Switch to dark mode'}
          onClick={() => settingsStore.toggleTheme()} type="button"
        >
          <Show when={isDark()} fallback={<IconMoon size={15} />}><IconSun size={15} /></Show>
        </button>
        <button
          class="icon-btn" id="focusBtn"
          title={isFullscreen() ? 'Exit focus mode' : 'Focus mode'}
          aria-label={isFullscreen() ? 'Exit focus mode' : 'Enter focus mode'}
          onClick={toggleFocus} type="button"
        >
          <Show when={isFullscreen()} fallback={<IconMaximize size={15} />}><IconMinimize size={15} /></Show>
        </button>
        <button class="user user-btn" id="userProfileBtn" title="Profile & Settings" onClick={props.onOpenSettings} type="button">
          <div class="avatar-wrap">
            <div class="avatar">{displayName()[0]?.toUpperCase() || 'R'}</div>
            <Show when={!settingsStore.settings.geminiApiKey.trim()}>
              <span class="user-warning-dot" title="Gemini API Key not configured" />
            </Show>
          </div>
          <span>{displayName()}</span>
        </button>
      </div>
    </header>
  );
}
