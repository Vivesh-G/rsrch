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

    const abortStream = () => {
      activeAbort?.abort();
      activeAbort = null;
      setIsStreaming(false);
      setStreamingText('');
    };

    const loadChats = async () => setChats(await driverFn().listChats());

    const selectChat = async (chatId: string) => {
      const token = ++switchToken;
      abortStream();
      setActiveChatId(chatId);
      setError(null);
      const msgs = await driverFn().getChatMessages(chatId);
      if (token === switchToken) setMessages(msgs);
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
      if (!(await driverFn().deleteChat(chatId))) return false;
      batch(() => {
        setChats((prev) => prev.filter((c) => c.id !== chatId));
        if (activeChatId() === chatId) { setActiveChatId(null); setMessages([]); }
      });
      return true;
    };

    const attachDoc = (docId: string) =>
      setAttachedDocIds((prev) => (prev.includes(docId) || prev.length >= MAX_ATTACHED_DOCS ? prev : [...prev, docId]));
    const detachDoc = (docId: string) =>
      setAttachedDocIds((prev) => prev.filter((id) => id !== docId));

    const sendMessage = async (text: string, fallbackDocId?: string | null) => {
      const trimmed = text.trim();
      if (!trimmed || isStreaming()) return null;
      const chatId = activeChatId() ?? (await createChat(fallbackDocId ?? null)).id;
      const token = switchToken;
      const ctrl = new AbortController();
      activeAbort = ctrl;

      setError(null);
      setIsStreaming(true);
      setStreamingText('');
      setMessages((prev) => [
        ...prev,
        { id: `temp_${Date.now()}`, chatId, role: 'user', content: trimmed, citedPages: [], createdAt: new Date().toISOString() },
      ]);

      const contextDocIds = attachedDocIds().length ? attachedDocIds() : fallbackDocId ? [fallbackDocId] : [];
      try {
        const reply = await driverFn().sendChatMessage({
          chatId, message: trimmed, contextDocIds,
          callbacks: {
            signal: ctrl.signal,
            onToken: (_d, acc) => { if (token === switchToken) setStreamingText(acc); },
          },
        });
        if (token === switchToken) {
          setMessages(await driverFn().getChatMessages(chatId));
          await loadChats();
        }
        return reply;
      } catch (err) {
        if (token === switchToken && !ctrl.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Failed to send message');
        }
        return null;
      } finally {
        if (activeAbort === ctrl) activeAbort = null;
        if (token === switchToken) { setIsStreaming(false); setStreamingText(''); }
      }
    };

    return {
      chats, activeChatId, messages, streamingText, isStreaming, error, attachedDocIds,
      loadChats, selectChat, createChat, deleteChat, attachDoc, detachDoc, abortStream, sendMessage,
    };
  });
}

export const chatStore = createChatStore();
