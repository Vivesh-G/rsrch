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
  let cardRef: HTMLDivElement | undefined;

  createEffect(() => {
    if (!props.open) return;
    const prevFocus = document.activeElement as HTMLElement | null;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        props.onClose();
        return;
      }
      if (e.key === 'Enter' && props.onEnter) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'BUTTON' || tag === 'TEXTAREA') return;
        e.preventDefault();
        props.onEnter();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    onCleanup(() => {
      window.removeEventListener('keydown', handleKeyDown);
      prevFocus?.focus?.();
    });
  });

  return (
    <Show when={props.open}>
      <div
        class="modal-backdrop"
        onClick={(e) => {
          if (e.target === e.currentTarget) props.onClose();
        }}
        style={{
          position: 'fixed',
          inset: 0,
          'z-index': 1000,
          display: 'flex',
          'align-items': 'center',
          'justify-content': 'center',
          background: 'rgba(0, 0, 0, 0.55)',
          padding: '16px',
        }}
      >
        <div
          ref={cardRef}
          role={props.role ?? 'dialog'}
          aria-modal="true"
          aria-label={props.title}
          class="modal-card"
          style={{
            width: '100%',
            'max-width': props.maxWidth ?? '520px',
            'max-height': '85vh',
            display: 'flex',
            'flex-direction': 'column',
            overflow: 'hidden',
            background: 'var(--bg)',
            border: '1px solid var(--border)',
            'border-radius': '10px',
            'box-shadow': '0 20px 50px rgba(0, 0, 0, 0.4)',
          }}
        >
          <div
            style={{
              display: 'flex',
              'align-items': 'center',
              'justify-content': 'space-between',
              padding: '12px 16px',
              'border-bottom': '1px solid var(--border)',
              'font-weight': 600,
              'font-size': '14px',
            }}
          >
            <span>{props.title}</span>
            <button
              type="button"
              class="icon-btn"
              aria-label="Close modal"
              onClick={props.onClose}
            >
              ✕
            </button>
          </div>
          <div style={{ padding: '16px', 'overflow-y': 'auto' }}>{props.children}</div>
        </div>
      </div>
    </Show>
  );
}
