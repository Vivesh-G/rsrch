import React, { useEffect, useRef } from 'react';
import { IconClose } from './Icons';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  children: React.ReactNode;
  cardClassName?: string;
  role?: 'dialog' | 'alertdialog';
  ariaLabel?: string;
  onEnter?: () => void;
  headerRight?: React.ReactNode;
  footer?: React.ReactNode;
  /** Render children directly inside modal-card without the padded .modal-body wrapper. */
  rawBody?: boolean;
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const Modal: React.FC<ModalProps> = ({
  open,
  onClose,
  title,
  children,
  cardClassName = '',
  role = 'dialog',
  ariaLabel,
  onEnter,
  headerRight,
  footer,
  rawBody = false,
}) => {
  const backdropRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const prevFocusedRef = useRef<HTMLElement | null>(null);

  // Restore focus to the element that opened the modal when it closes.
  useEffect(() => {
    if (!open) return;
    prevFocusedRef.current = document.activeElement as HTMLElement | null;
    // If nothing inside the modal was autoFocused, focus the card container
    // so keyboard navigation starts inside the modal.
    const card = cardRef.current;
    if (card && !card.contains(document.activeElement)) {
      const firstFocusable = card.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      (firstFocusable ?? card).focus();
    }
    return () => {
      const prev = prevFocusedRef.current;
      prevFocusedRef.current = null;
      if (prev && typeof prev.focus === 'function' && document.contains(prev)) {
        prev.focus();
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // Only handle keys if this modal is the topmost open modal.
      const backdrops = document.querySelectorAll('.modal-backdrop');
      if (backdrops.length > 0 && backdrops[backdrops.length - 1] !== backdropRef.current) {
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }

      if (e.key === 'Tab' && cardRef.current) {
        const focusables = Array.from(
          cardRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter((el) => el.offsetParent !== null || el === document.activeElement);
        if (focusables.length === 0) {
          e.preventDefault();
          cardRef.current.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey) {
          if (!active || active === first || !cardRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (!active || active === last || !cardRef.current.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
        return;
      }

      if (e.key === 'Enter' && onEnter && !e.isComposing) {
        const target = e.target as HTMLElement | null;
        // Let native button activation and textarea newlines work instead of
        // double-firing or triggering Confirm when Cancel is focused.
        if (
          target &&
          (target.tagName === 'BUTTON' ||
            target.tagName === 'TEXTAREA' ||
            Boolean(target.closest('button')))
        ) {
          return;
        }
        e.preventDefault();
        onEnter();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, onEnter]);

  if (!open) return null;

  return (
    <div ref={backdropRef} className="modal-backdrop" onClick={onClose}>
      <div
        ref={cardRef}
        className={`modal-card ${cardClassName}`.trim()}
        role={role}
        aria-modal="true"
        aria-label={ariaLabel || (typeof title === 'string' ? title : undefined)}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <div className="modal-title">{title}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {headerRight}
            <button
              className="icon-btn small modal-close"
              onClick={onClose}
              title="Close"
              aria-label="Close modal"
              type="button"
            >
              <IconClose size={12} />
            </button>
          </div>
        </div>
        {rawBody ? children : <div className="modal-body">{children}</div>}
        {footer}
      </div>
    </div>
  );
};

