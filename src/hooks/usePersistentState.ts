import { useEffect, useRef, useState } from 'react';
import { readStoredJson, writeStoredJson } from '../utils/storage';

/**
 * React state backed by localStorage with debounced JSON writes so 60fps
 * UI updates (like sidebar dragging) batch into a single write.
 */
export function usePersistentState<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => readStoredJson(key, initial));
  const initialRef = useRef(initial);
  initialRef.current = initial;

  const keyRef = useRef(key);
  const valueRef = useRef(value);
  valueRef.current = value;

  const hasMountedRef = useRef(false);
  const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirtyRef = useRef(false);

  // Re-read state if the storage key changes dynamically.
  useEffect(() => {
    if (keyRef.current === key) return;
    if (pendingTimerRef.current) {
      clearTimeout(pendingTimerRef.current);
      pendingTimerRef.current = null;
    }
    if (dirtyRef.current) {
      writeStoredJson(keyRef.current, valueRef.current);
      dirtyRef.current = false;
    }
    keyRef.current = key;
    hasMountedRef.current = false;
    setValue(readStoredJson(key, initialRef.current));
  }, [key]);

  // Debounced write on value change, skipping the redundant initial mount write.
  useEffect(() => {
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      return;
    }
    dirtyRef.current = true;
    const t = setTimeout(() => {
      pendingTimerRef.current = null;
      dirtyRef.current = false;
      writeStoredJson(key, value);
    }, 250);
    pendingTimerRef.current = t;
    return () => {
      clearTimeout(t);
      if (pendingTimerRef.current === t) {
        pendingTimerRef.current = null;
      }
    };
  }, [key, value]);

  // Flush any pending write on tab hide or unload.
  useEffect(() => {
    const flush = () => {
      if (!dirtyRef.current) return;
      if (pendingTimerRef.current) {
        clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
      dirtyRef.current = false;
      writeStoredJson(keyRef.current, valueRef.current);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('beforeunload', flush);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('beforeunload', flush);
    };
  }, []);

  return [value, setValue] as const;
}
