import { createEffect, createSignal, For, onCleanup, Show } from 'solid-js';
import { chatStore, MAX_ATTACHED_DOCS, notesStore, workspacesStore } from '../stores';
import { emitAppEvent, onAppEvent } from './events';
import { renderInlineMarkdown } from './MarkdownEditor';

const SUGGESTED_PROMPTS = [
  'Summarize the key contributions with page citations',
  'List the experimental datasets and metrics used',
  '/latex write an abstract section summarizing the paper',
];

export function ChatPanel() {
  let messagesEndRef: HTMLDivElement | undefined;
  let textareaRef: HTMLTextAreaElement | undefined;

  const [input, setInput] = createSignal('');
  const [showHistory, setShowHistory] = createSignal(false);
  const [copiedId, setCopiedId] = createSignal<string | null>(null);

  createEffect(() => {
    void chatStore.messages().length;
    void chatStore.streamingText();
    messagesEndRef?.scrollIntoView({ block: 'end' });
  });

  createEffect(() => {
    const unsubSend = onAppEvent('chat-send', ({ message, docId }) => {
      void chatStore.sendMessage(message, docId ?? workspacesStore.activeDocId());
    });
    const unsubAppend = onAppEvent('chat-append', ({ text }) => {
      setInput((prev) => (prev ? `${prev}\n${text}` : text));
      textareaRef?.focus();
    });
    onCleanup(() => { unsubSend(); unsubAppend(); });
  });

  const handleSend = async () => {
    const text = input().trim();
    if (!text || chatStore.isStreaming()) return;
    setInput('');
    if (textareaRef) textareaRef.style.height = 'auto';
    await chatStore.sendMessage(text, workspacesStore.activeDocId());
  };

  const handleCitationClick = (e: MouseEvent) => {
    const page = Number.parseInt((e.target as HTMLElement | null)?.closest<HTMLElement>('.pdf-page-ref')?.dataset.page ?? '', 10);
    if (Number.isFinite(page) && page > 0) {
      emitAppEvent('jump-to-page', { docId: workspacesStore.activeDocId() ?? undefined, page });
    }
  };

  const handleCopyPatch = (msgId: string, code: string) => {
    void navigator.clipboard.writeText(code).catch(() => {});
    setCopiedId(msgId);
    setTimeout(() => { if (copiedId() === msgId) setCopiedId(null); }, 1500);
  };

  const activeDoc = () => workspacesStore.activeDoc();
  const canAttachCurrent = () => {
    const d = activeDoc();
    const attached = chatStore.attachedDocIds();
    return Boolean(d && !attached.includes(d.id) && attached.length < MAX_ATTACHED_DOCS);
  };

  return (
    <div class="panel-col">
      <div class="chat-bar">
        <div class="row-gap-6">
          <button type="button" class="modal-btn secondary btn-xxs" onClick={() => void chatStore.createChat(workspacesStore.activeDocId())}>
            + New Chat
          </button>
          <button type="button" class="modal-btn secondary btn-xxs" onClick={() => setShowHistory((v) => !v)}>
            History ({chatStore.chats().length})
          </button>
        </div>
        <Show when={canAttachCurrent()}>
          <button type="button" class="modal-btn secondary btn-xxs" onClick={() => { const d = activeDoc(); if (d) chatStore.attachDoc(d.id); }}>
            + Attach {activeDoc()?.name.slice(0, 18)}
          </button>
        </Show>
      </div>

      <Show when={showHistory()}>
        <div class="chat-history">
          <Show
            when={chatStore.chats().length > 0}
            fallback={<div class="muted-sm pad-6">No previous chats.</div>}
          >
            <For each={chatStore.chats()}>
              {(s) => (
                <div class={`chat-history-row ${chatStore.activeChatId() === s.id ? 'is-active' : ''}`}>
                  <button type="button" class="chat-history-btn" onClick={() => { void chatStore.selectChat(s.id); setShowHistory(false); }}>
                    {s.title}
                    <Show when={s.originTitle}><span class="muted-inline"> · {s.originTitle}</span></Show>
                  </button>
                  <button type="button" class="icon-btn btn-xxs" aria-label="Delete chat" onClick={() => void chatStore.deleteChat(s.id)}>✕</button>
                </div>
              )}
            </For>
          </Show>
        </div>
      </Show>

      <Show when={chatStore.attachedDocIds().length > 0}>
        <div class="chip-wrap">
          <For each={chatStore.attachedDocIds()}>
            {(docId) => {
              const doc = () => workspacesStore.allDocuments().find((d) => d.id === docId);
              return (
                <span class="context-chip">
                  {doc()?.noteTitle || doc()?.name || docId}
                  <button type="button" class="plain-btn" aria-label="Detach document" onClick={() => chatStore.detachDoc(docId)}>×</button>
                </span>
              );
            }}
          </For>
        </div>
      </Show>

      <div class="chat-messages" onClick={handleCitationClick}>
        <Show when={chatStore.messages().length === 0 && !chatStore.isStreaming()}>
          <div class="chat-empty">
            <div>Ask questions grounded in your attached PDFs, or use <code>/latex</code> &amp; <code>/fix</code>.</div>
            <div class="chip-wrap">
              <For each={SUGGESTED_PROMPTS}>
                {(prompt) => (
                  <button type="button" class="modal-btn secondary btn-xs text-left" onClick={() => void chatStore.sendMessage(prompt, workspacesStore.activeDocId())}>
                    {prompt}
                  </button>
                )}
              </For>
            </div>
          </div>
        </Show>

        <For each={chatStore.messages()}>
          {(msg) => (
            <div class={`chat-bubble ${msg.role === 'user' ? 'is-user' : ''}`}>
              <div innerHTML={renderInlineMarkdown(msg.content)} />
              <Show when={msg.citedPages.length > 0}>
                <div class="chip-wrap mt-6">
                  <For each={msg.citedPages}>
                    {(page) => <button type="button" class="pdf-page-ref fs-11" data-page={page}>p. {page}</button>}
                  </For>
                </div>
              </Show>
              <Show when={msg.codePatch}>
                {(code) => (
                  <div class="row-gap-6 mt-6">
                    <button type="button" class="modal-btn secondary btn-xxs" onClick={() => handleCopyPatch(msg.id, code())}>
                      {copiedId() === msg.id ? 'Copied!' : 'Copy LaTeX'}
                    </button>
                    <Show when={activeDoc()?.docType === 'latex'}>
                      <button type="button" class="modal-btn primary btn-xxs" onClick={() => { const d = activeDoc(); if (d) notesStore.updateNote(d.id, code(), 200); }}>
                        Apply to Editor
                      </button>
                    </Show>
                  </div>
                )}
              </Show>
            </div>
          )}
        </For>

        <Show when={chatStore.isStreaming()}>
          <div class="chat-bubble">{chatStore.streamingText() || 'Thinking…'}</div>
        </Show>

        <Show when={chatStore.error()}>
          {(err) => <div role="alert" class="text-danger fs-12 pad-6">{err()}</div>}
        </Show>

        <div ref={messagesEndRef} />
      </div>

      <div class="chat-composer">
        <textarea
          ref={textareaRef} rows={2} class="chat-input"
          aria-label="Chat message input"
          placeholder="Ask about this paper, or type /latex or /fix…"
          value={input()}
          onInput={(e) => setInput(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void handleSend(); } }}
        />
        <Show
          when={chatStore.isStreaming()}
          fallback={
            <button type="button" class="modal-btn primary btn-send" disabled={!input().trim()} onClick={() => void handleSend()}>
              Send
            </button>
          }
        >
          <button type="button" class="modal-btn danger btn-send" onClick={() => chatStore.abortStream()}>Stop</button>
        </Show>
      </div>
    </div>
  );
}
