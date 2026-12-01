import { createEffect, createSignal, For, onCleanup, Show } from 'solid-js';
import { chatStore, MAX_ATTACHED_DOCS, notesStore, workspacesStore } from '../stores';
import { emitAppEvent, onAppEvent } from './events';
import { renderInlineMarkdown } from './MarkdownEditor';

export function ChatPanel() {
  let messagesEndRef: HTMLDivElement | undefined;
  let textareaRef: HTMLTextAreaElement | undefined;

  const [input, setInput] = createSignal('');
  const [showHistory, setShowHistory] = createSignal(false);
  const [copiedId, setCopiedId] = createSignal<string | null>(null);

  // Auto-scroll when messages or streaming text updates
  createEffect(() => {
    void chatStore.messages().length;
    void chatStore.streamingText();
    messagesEndRef?.scrollIntoView({ block: 'end' });
  });

  // Subscribe to cross-panel AI requests ("Ask AI" and "Fix with AI")
  createEffect(() => {
    const unsubSend = onAppEvent('chat-send', ({ message, docId }) => {
      void chatStore.sendMessage(message, docId ?? workspacesStore.activeDocId());
    });
    const unsubAppend = onAppEvent('chat-append', ({ text }) => {
      setInput((prev) => (prev ? `${prev}\n${text}` : text));
      textareaRef?.focus();
    });
    onCleanup(() => {
      unsubSend();
      unsubAppend();
    });
  });

  const handleSend = async () => {
    const text = input().trim();
    if (!text || chatStore.isStreaming()) return;
    setInput('');
    if (textareaRef) textareaRef.style.height = 'auto';
    await chatStore.sendMessage(text, workspacesStore.activeDocId());
  };

  const handleCitationClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null;
    const btn = target?.closest<HTMLElement>('.pdf-page-ref');
    if (btn?.dataset.page) {
      const page = Number.parseInt(btn.dataset.page, 10);
      if (Number.isFinite(page) && page > 0) {
        emitAppEvent('jump-to-page', {
          docId: workspacesStore.activeDocId() ?? undefined,
          page,
        });
      }
    }
  };

  const handleCopyPatch = (msgId: string, code: string) => {
    void navigator.clipboard.writeText(code).catch(() => {});
    setCopiedId(msgId);
    setTimeout(() => {
      if (copiedId() === msgId) setCopiedId(null);
    }, 1500);
  };

  const handleApplyPatch = (code: string) => {
    const doc = workspacesStore.activeDoc();
    if (!doc || doc.docType !== 'latex') return;
    notesStore.updateNote(doc.id, code, 200);
  };

  const activeDoc = () => workspacesStore.activeDoc();
  const canAttachCurrent = () => {
    const d = activeDoc();
    if (!d) return false;
    const attached = chatStore.attachedDocIds();
    return !attached.includes(d.id) && attached.length < MAX_ATTACHED_DOCS;
  };

  return (
    <div style={{ display: 'flex', 'flex-direction': 'column', flex: 1, overflow: 'hidden', gap: '8px' }}>
      {/* Header controls */}
      <div
        style={{
          display: 'flex',
          'align-items': 'center',
          'justify-content': 'space-between',
          gap: '6px',
          'padding-bottom': '6px',
          'border-bottom': '1px solid var(--border)',
        }}
      >
        <div style={{ display: 'flex', gap: '6px' }}>
          <button
            type="button"
            class="modal-btn secondary"
            style={{ padding: '3px 8px', 'font-size': '11px' }}
            onClick={() => void chatStore.createChat(workspacesStore.activeDocId())}
          >
            + New Chat
          </button>
          <button
            type="button"
            class="modal-btn secondary"
            style={{ padding: '3px 8px', 'font-size': '11px' }}
            onClick={() => setShowHistory((v) => !v)}
          >
            History ({chatStore.chats().length})
          </button>
        </div>

        <Show when={canAttachCurrent()}>
          <button
            type="button"
            class="modal-btn secondary"
            style={{ padding: '3px 8px', 'font-size': '11px' }}
            onClick={() => {
              const d = activeDoc();
              if (d) chatStore.attachDoc(d.id);
            }}
          >
            + Attach {activeDoc()?.name.slice(0, 18)}
          </button>
        </Show>
      </div>

      {/* Chat history drawer */}
      <Show when={showHistory()}>
        <div
          style={{
            'max-height': '140px',
            'overflow-y': 'auto',
            border: '1px solid var(--border)',
            'border-radius': '6px',
            padding: '4px',
            display: 'flex',
            'flex-direction': 'column',
            gap: '2px',
          }}
        >
          <Show
            when={chatStore.chats().length > 0}
            fallback={<div style={{ padding: '6px', 'font-size': '12px', opacity: 0.6 }}>No previous chats.</div>}
          >
            <For each={chatStore.chats()}>
              {(session) => (
                <div
                  style={{
                    display: 'flex',
                    'align-items': 'center',
                    'justify-content': 'space-between',
                    padding: '4px 6px',
                    'border-radius': '4px',
                    background:
                      chatStore.activeChatId() === session.id ? 'var(--bg-hover)' : 'transparent',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      void chatStore.selectChat(session.id);
                      setShowHistory(false);
                    }}
                    style={{
                      flex: 1,
                      'text-align': 'left',
                      background: 'none',
                      border: 'none',
                      color: 'var(--text)',
                      cursor: 'pointer',
                      'font-size': '12px',
                    }}
                  >
                    {session.title}
                    <Show when={session.originTitle}>
                      <span style={{ opacity: 0.55 }}> · {session.originTitle}</span>
                    </Show>
                  </button>
                  <button
                    type="button"
                    class="icon-btn"
                    aria-label="Delete chat"
                    onClick={() => void chatStore.deleteChat(session.id)}
                    style={{ 'font-size': '11px', padding: '2px 6px' }}
                  >
                    ✕
                  </button>
                </div>
              )}
            </For>
          </Show>
        </div>
      </Show>

      {/* Attached context chips */}
      <Show when={chatStore.attachedDocIds().length > 0}>
        <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '4px' }}>
          <For each={chatStore.attachedDocIds()}>
            {(docId) => {
              const doc = () => workspacesStore.allDocuments().find((d) => d.id === docId);
              return (
                <span
                  style={{
                    display: 'inline-flex',
                    'align-items': 'center',
                    gap: '4px',
                    padding: '2px 8px',
                    'border-radius': '999px',
                    'font-size': '11px',
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border)',
                  }}
                >
                  {doc()?.noteTitle || doc()?.name || docId}
                  <button
                    type="button"
                    aria-label="Detach document"
                    onClick={() => chatStore.detachDoc(docId)}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'var(--text)',
                      cursor: 'pointer',
                      padding: 0,
                      'font-size': '11px',
                    }}
                  >
                    ×
                  </button>
                </span>
              );
            }}
          </For>
        </div>
      </Show>

      {/* Message list */}
      <div
        onClick={handleCitationClick}
        style={{
          flex: 1,
          'overflow-y': 'auto',
          display: 'flex',
          'flex-direction': 'column',
          gap: '10px',
          padding: '4px 2px',
        }}
      >
        <Show when={chatStore.messages().length === 0 && !chatStore.isStreaming()}>
          <div style={{ opacity: 0.7, 'font-size': '12px', display: 'flex', 'flex-direction': 'column', gap: '6px', padding: '8px' }}>
            <div>Ask questions grounded in your attached PDFs, or use <code>/latex</code> &amp; <code>/fix</code>.</div>
            <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '6px', 'margin-top': '4px' }}>
              <For
                each={[
                  'Summarize the key contributions with page citations',
                  'List the experimental datasets and metrics used',
                  '/latex write an abstract section summarizing the paper',
                ]}
              >
                {(prompt) => (
                  <button
                    type="button"
                    class="modal-btn secondary"
                    style={{ 'font-size': '11px', padding: '4px 8px', 'text-align': 'left' }}
                    onClick={() => void chatStore.sendMessage(prompt, workspacesStore.activeDocId())}
                  >
                    {prompt}
                  </button>
                )}
              </For>
            </div>
          </div>
        </Show>

        <For each={chatStore.messages()}>
          {(msg) => (
            <div
              style={{
                'align-self': msg.role === 'user' ? 'flex-end' : 'stretch',
                'max-width': msg.role === 'user' ? '85%' : '100%',
                padding: '8px 10px',
                'border-radius': '8px',
                background: msg.role === 'user' ? 'var(--bg-hover)' : 'var(--bg-subtle)',
                border: '1px solid var(--border)',
                'font-size': '13px',
                'line-height': '1.55',
                'white-space': 'pre-wrap',
              }}
            >
              <div innerHTML={renderInlineMarkdown(msg.content)} />

              <Show when={msg.citedPages.length > 0}>
                <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '4px', 'margin-top': '6px' }}>
                  <For each={msg.citedPages}>
                    {(page) => (
                      <button
                        type="button"
                        class="pdf-page-ref"
                        data-page={page}
                        style={{ 'font-size': '11px' }}
                      >
                        p. {page}
                      </button>
                    )}
                  </For>
                </div>
              </Show>

              <Show when={msg.codePatch}>
                {(code) => (
                  <div style={{ display: 'flex', gap: '6px', 'margin-top': '6px' }}>
                    <button
                      type="button"
                      class="modal-btn secondary"
                      style={{ 'font-size': '11px', padding: '2px 8px' }}
                      onClick={() => handleCopyPatch(msg.id, code())}
                    >
                      {copiedId() === msg.id ? 'Copied!' : 'Copy LaTeX'}
                    </button>
                    <Show when={activeDoc()?.docType === 'latex'}>
                      <button
                        type="button"
                        class="modal-btn primary"
                        style={{ 'font-size': '11px', padding: '2px 8px' }}
                        onClick={() => handleApplyPatch(code())}
                      >
                        Apply to Editor
                      </button>
                    </Show>
                  </div>
                )}
              </Show>
            </div>
          )}
        </For>

        {/* Live SSE streaming bubble */}
        <Show when={chatStore.isStreaming()}>
          <div
            style={{
              padding: '8px 10px',
              'border-radius': '8px',
              background: 'var(--bg-subtle)',
              border: '1px solid var(--border)',
              'font-size': '13px',
              'line-height': '1.55',
              'white-space': 'pre-wrap',
            }}
          >
            {chatStore.streamingText() || 'Thinking…'}
          </div>
        </Show>

        <Show when={chatStore.error()}>
          {(err) => (
            <div role="alert" style={{ color: '#ef4444', 'font-size': '12px', padding: '6px' }}>
              {err()}
            </div>
          )}
        </Show>

        <div ref={messagesEndRef} />
      </div>

      {/* Composer */}
      <div style={{ display: 'flex', gap: '6px', 'align-items': 'flex-end' }}>
        <textarea
          ref={textareaRef}
          rows={2}
          aria-label="Chat message input"
          placeholder="Ask about this paper, or type /latex or /fix…"
          value={input()}
          onInput={(e) => setInput(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void handleSend();
            }
          }}
          style={{
            flex: 1,
            resize: 'none',
            padding: '8px 10px',
            'border-radius': '6px',
            border: '1px solid var(--border)',
            background: 'var(--bg-subtle)',
            color: 'var(--text)',
            'font-size': '13px',
          }}
        />
        <Show
          when={chatStore.isStreaming()}
          fallback={
            <button
              type="button"
              class="modal-btn primary"
              disabled={!input().trim()}
              onClick={() => void handleSend()}
              style={{ padding: '8px 14px', 'font-size': '12px' }}
            >
              Send
            </button>
          }
        >
          <button
            type="button"
            class="modal-btn danger"
            onClick={() => chatStore.abortStream()}
            style={{ padding: '8px 14px', 'font-size': '12px' }}
          >
            Stop
          </button>
        </Show>
      </div>
    </div>
  );
}
