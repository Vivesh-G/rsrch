import type { JSX } from 'solid-js';

export interface IconProps { size?: number; class?: string; style?: JSX.CSSProperties; }

const strokeIcon = (dSize: number, sw: number, body: () => JSX.Element) => (p: IconProps) => (
  <svg
    width={p.size ?? dSize} height={p.size ?? dSize} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width={sw} stroke-linecap="round" stroke-linejoin="round"
    class={`icon-svg ${p.class ?? ''}`} style={p.style} aria-hidden="true"
  >
    {body()}
  </svg>
);

export const IconLogo = (p: IconProps) => (
  <svg width={p.size ?? 24} height={p.size ?? 24} viewBox="0 0 32 32" fill="none" class={`icon-svg ${p.class ?? ''}`} style={{ overflow: 'visible', ...p.style }} aria-hidden="true">
    <circle cx="12" cy="16" r="10" fill="currentColor" />
    <circle cx="20" cy="16" r="9" fill="var(--surface, #fff)" stroke="currentColor" stroke-width="2" />
  </svg>
);

export const IconLatex = strokeIcon(16, 2, () => <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><path d="M10 13l-2 2 2 2" /><path d="M14 17l2-2-2-2" /></>);
export const IconDoc = strokeIcon(16, 2, () => <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" /><polyline points="10 9 9 9 8 9" /></>);
export const IconRef = strokeIcon(16, 2, () => <><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" /><polyline points="10 2 10 10 13 7 16 10 16 2" /></>);
export const IconSearch = strokeIcon(15, 2.2, () => <><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></>);
export const IconSun = strokeIcon(15, 2, () => <><circle cx="12" cy="12" r="5" /><path d="M12 1v2m0 18v2M4.22 4.22l1.42 1.42m12.72 12.72 1.42 1.42M1 12h2m18 0h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" /></>);
export const IconMoon = strokeIcon(15, 2, () => <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />);
export const IconMaximize = strokeIcon(15, 2, () => <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />);
export const IconMinimize = strokeIcon(15, 2, () => <path d="M4 14h6m0 0v6m0-6L3 21m17-7h-6m0 0v6m0-6l7 7M4 10h6m0 0V4m0 6L3 3m17 7h-6m0 0V4m0 6l7-7" />);
export const IconTrash = strokeIcon(14, 2, () => <><polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /><line x1="10" y1="11" x2="10" y2="17" /><line x1="14" y1="11" x2="14" y2="17" /></>);
export const IconPlus = strokeIcon(13, 2.4, () => <><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></>);
export const IconClose = strokeIcon(13, 2.2, () => <><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>);
export const IconChevronLeft = strokeIcon(14, 2.2, () => <polyline points="15 18 9 12 15 6" />);
export const IconChevronRight = strokeIcon(14, 2.2, () => <polyline points="9 18 15 12 9 6" />);
export const IconChat = strokeIcon(15, 2, () => <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />);
export const IconKeyboard = strokeIcon(15, 2, () => <><rect x="2" y="4" width="20" height="16" rx="2" ry="2" /><path d="M6 8h.01M10 8h.01M14 8h.01M18 8h.01M8 16h8" /></>);
export const IconSave = strokeIcon(13, 2, () => <><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" /><polyline points="17 21 17 13 7 13 7 21" /><polyline points="7 3 7 8 15 8" /></>);
export const IconCheck = strokeIcon(13, 2.4, () => <polyline points="20 6 9 17 4 12" />);
export const IconDownload = strokeIcon(13, 2, () => <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></>);
export const IconCalendar = strokeIcon(12, 2, () => <><rect x="3" y="4" width="18" height="18" rx="2" ry="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></>);
export const IconPencil = strokeIcon(15, 2, () => <><path d="M12 20h9" /><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" /></>);
export const IconBook = strokeIcon(24, 1.8, () => <><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /></>);
export const IconFolder = strokeIcon(15, 2, () => <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />);
export const IconZoomIn = strokeIcon(14, 2, () => <><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /><line x1="11" y1="8" x2="11" y2="14" /><line x1="8" y1="11" x2="14" y2="11" /></>);
export const IconZoomOut = strokeIcon(14, 2, () => <><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /><line x1="8" y1="11" x2="14" y2="11" /></>);
