export interface AppEventMap {
  'jump-to-page': { docId?: string; page: number };
  'scroll-to-rect': {
    docId?: string;
    page: number;
    x: number;
    y: number;
    width: number;
    height: number;
  };
  'jump-to-line': { docId?: string; line: number };
  'chat-send': { message: string; docId?: string };
  'chat-append': { text: string; docId?: string };
}

type EventKey = keyof AppEventMap;
type Listener<K extends EventKey> = (payload: AppEventMap[K]) => void;

const listeners = new Map<EventKey, Set<Listener<never>>>();

export function emitAppEvent<K extends EventKey>(event: K, payload: AppEventMap[K]): void {
  const set = listeners.get(event);
  if (!set) return;
  for (const fn of Array.from(set)) {
    (fn as Listener<K>)(payload);
  }
}

export function onAppEvent<K extends EventKey>(event: K, fn: Listener<K>): () => void {
  let set = listeners.get(event);
  if (!set) {
    set = new Set();
    listeners.set(event, set);
  }
  set.add(fn as Listener<never>);
  return () => {
    set?.delete(fn as Listener<never>);
  };
}
