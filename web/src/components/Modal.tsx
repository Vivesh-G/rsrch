import { createEffect, onCleanup, Show, type JSX } from 'solid-js';

export interface ModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  onEnter?: () => void;
  role?: 'dialog' | 'alertdialog';
  maxWidth?: string;
  children: JSX.Element;
}

export function Modal(props: ModalProps) {
  createEffect(() => {
    if (!props.open) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === 'Escape') { e.preventDefault(); props.onClose(); return; }
      if (e.key === 'Enter' && props.onEnter) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== 'BUTTON' && tag !== 'TEXTAREA') { e.preventDefault(); props.onEnter(); }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    onCleanup(() => { window.removeEventListener('keydown', onKeyDown); prevFocus?.focus?.(); });
  });

  return (
    <Show when={props.open}>
      <div class="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) props.onClose(); }}>
        <div
          role={props.role ?? 'dialog'}
          aria-modal="true"
          aria-label={props.title}
          class="modal-card"
          style={{ 'max-width': props.maxWidth ?? '520px' }}
        >
          <div class="modal-card-head">
            <span>{props.title}</span>
            <button type="button" class="icon-btn" aria-label="Close modal" onClick={props.onClose}>✕</button>
          </div>
          <div class="modal-card-body">{props.children}</div>
        </div>
      </div>
    </Show>
  );
}
