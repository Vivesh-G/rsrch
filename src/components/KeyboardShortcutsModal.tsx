import React, { useMemo } from 'react';
import { Modal } from './Modal';

interface KeyboardShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface ShortcutCategory {
  title: string;
  items: { key: string; description: string }[];
}

function getIsMac(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
}

function buildShortcutData(mod: string, alt: string): ShortcutCategory[] {
  return [
    {
      title: 'Global & LaTeX / BibTeX',
      items: [
        { key: `${mod} + K`, description: 'Focus search bar (outside text editors)' },
        { key: `${mod} + S`, description: 'Save note, compile LaTeX, or save BibTeX' },
        { key: 'Esc', description: 'Close modals, menus, or blur editor' },
      ],
    },
    {
      title: 'Slash Commands (Markdown & LaTeX)',
      items: [
        { key: '/', description: 'Open slash commands menu' },
        { key: '↑ / ↓', description: 'Navigate commands list' },
        { key: 'Enter / Tab', description: 'Insert selected block or snippet' },
      ],
    },
    {
      title: 'Markdown Notes — Inline Formatting',
      items: [
        { key: `${mod} + B`, description: 'Bold text (**text**)' },
        { key: `${mod} + I`, description: 'Italic text (*text*)' },
        { key: `${mod} + E / \``, description: 'Inline code (`code`)' },
        { key: `${mod} + K`, description: 'Insert link (inside Markdown editor)' },
      ],
    },
    {
      title: 'Markdown Notes — Blocks & Lines',
      items: [
        { key: `${mod} + 1 / 2 / 3`, description: 'Heading 1, 2, or 3' },
        { key: `${mod} + 0 / 4`, description: 'Clear heading (normal paragraph)' },
        { key: `${mod} + Enter`, description: 'Toggle to-do checkbox done/undone' },
        { key: `${mod} + Shift + T`, description: 'To-do checkbox (- [ ])' },
        { key: `${mod} + Shift + L`, description: 'Bullet list item (- )' },
        { key: `${mod} + Shift + O`, description: 'Numbered list item (1. )' },
        { key: `${mod} + Shift + Q`, description: 'Blockquote (> )' },
        { key: `${mod} + Shift + K / D`, description: 'Delete current line' },
        { key: `${alt} + ↑ / ↓`, description: 'Move line up / down' },
        { key: 'Tab / Shift + Tab', description: 'Indent / outdent line' },
      ],
    },
  ];
}

export const KeyboardShortcutsModal: React.FC<KeyboardShortcutsModalProps> = ({
  isOpen,
  onClose,
}) => {
  const categories = useMemo(() => {
    const isMac = getIsMac();
    return buildShortcutData(isMac ? '⌘' : 'Ctrl', isMac ? '⌥' : 'Alt');
  }, []);

  return (
    <Modal open={isOpen} onClose={onClose} title="Keyboard Shortcuts">
      <div className="shortcuts-grid">
        {categories.map((cat) => (
          <div key={cat.title} className="shortcut-category">
            <div className="shortcut-category-title">{cat.title}</div>
            <div className="shortcut-list">
              {cat.items.map((item) => (
                <div key={`${cat.title}-${item.key}`} className="shortcut-row">
                  <span className="shortcut-desc">{item.description}</span>
                  <kbd className="shortcut-kbd">{item.key}</kbd>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
};
