import { batch, createRoot, createSignal } from 'solid-js';
import type { ClientStorageDriver } from '../core/storageDriver';
import type { ChatMessage, ChatSession } from '../core/types';
import { getDriver } from './driver';

export const MAX_ATTACHED_DOCS = 6;

export function createChatStore(driverFn: () => ClientStorageDriver = getDriver) {
  return createRoot(() => {
    const [chats, setChats] = createSignal<ChatSession[]>([]);
    const [activeChatId, setActiveChatId] = createSignal<string | null>(null);
    const [messages, setMessages] = createSignal<ChatMessage[]>([]);
    const [streamingText, setStreamingText] = createSignal('');
    const [isStreaming, setIsStreaming] = createSignal(false);
    const [error, setError] = createSignal<string | null>(null);
    const [attachedDocIds, setAttachedDocIds] = createSignal<string[]>([]);

    let activeAbort: AbortController | null = null;
    let switchToken = 0;

    const loadChats = async () => {
      const list = await driverFn().listChats();
      setChats(list);
    };

    const selectChat = async (chatId: string) => {
      switchToken += 1;
      const token = switchToken;
      abortStream();
      setActiveChatId(chatId);
      setError(null);
      const msgs = await driverFn().getChatMessages(chatId);
      if (token === switchToken) {
        setMessages(msgs);
      }
    };

    const createChat = async (originDocId?: string | null) => {
      switchToken += 1;
      abortStream();
      const session = await driverFn().createChat({ originDocId: originDocId ?? null });
      batch(() => {
        setChats((prev) => [session, ...prev]);
        setActiveChatId(session.id);
        setMessages([]);
        setError(null);
      });
      return session;
    };

    const deleteChat = async (chatId: string) => {
      const ok = await driverFn().deleteChat(chatId);
      if (!ok) return false;
      const next = chats().filter((c) => c.id !== chatId);
      batch(() => {
        setChats(next);
        if (activeChatId() === chatId) {
          setActiveChatId(null);
          setMessages([]);
        }
      });
      return true;
    };

    const attachDoc = (docId: string) => {
      setAttachedDocIds((prev) => {
        if (prev.includes(docId) || prev.length >= MAX_ATTACHED_DOCS) return prev;
        return [...prev, docId];
      });
    };

    const detachDoc = (docId: string) => {
      setAttachedDocIds((prev) => prev.filter((id) => id !== docId));
    };

    const abortStream = () => {
      if (activeAbort) {
        activeAbort.abort();
        activeAbort = null;
      }
      setIsStreaming(false);
      setStreamingText('');
    };

    const sendMessage = async (text: string, fallbackDocId?: string | null) => {
      const trimmed = text.trim();
      if (!trimmed || isStreaming()) return null;

      let chatId = activeChatId();
      if (!chatId) {
        const created = await createChat(fallbackDocId ?? null);
        chatId = created.id;
      }

      const token = switchToken;
      const ctrl = new AbortController();
      activeAbort = ctrl;

      setError(null);
      setIsStreaming(true);
      setStreamingText('');

      const contextDocIds =
        attachedDocIds().length > 0
          ? attachedDocIds()
          : fallbackDocId
            ? [fallbackDocId]
            : [];

      // Optimistic user bubble
      const tempUserMsg: ChatMessage = {
        id: `temp_${Date.now()}`,
        chatId,
        role: 'user',
        content: trimmed,
        citedPages: [],
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, tempUserMsg]);

      try {
        const reply = await driverFn().sendChatMessage({
          chatId,
          message: trimmed,
          contextDocIds,
          callbacks: {
            signal: ctrl.signal,
            onToken: (_delta, accumulated) => {
              if (token === switchToken) {
                setStreamingText(accumulated);
              }
            },
          },
        });

        if (token === switchToken) {
          const synced = await driverFn().getChatMessages(chatId);
          setMessages(synced);
          await loadChats();
        }
        return reply;
      } catch (err) {
        if (token === switchToken && !ctrl.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Failed to send message');
        }
        return null;
      } finally {
        if (activeAbort === ctrl) {
          activeAbort = null;
        }
        if (token === switchToken) {
          setIsStreaming(false);
          setStreamingText('');
        }
      }
    };

    return {
      chats,
      activeChatId,
      messages,
      streamingText,
      isStreaming,
      error,
      attachedDocIds,
      loadChats,
      selectChat,
      createChat,
      deleteChat,
      attachDoc,
      detachDoc,
      abortStream,
      sendMessage,
    };
  });
}

export const chatStore = createChatStore();
