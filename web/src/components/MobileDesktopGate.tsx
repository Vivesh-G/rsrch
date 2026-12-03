import { createEffect, createSignal, onCleanup, onMount } from 'solid-js';
import { IconLogo } from './Icons';

const MOBILE_QUERY = '(max-width: 767px), (max-height: 500px) and (pointer: coarse)';

function DesktopWorkspaceIllustration() {
  return (
    <svg
      class="mobile-gate-illustration"
      viewBox="0 0 320 206"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="Illustration showing a desktop monitor with a multi-pane research workspace and a smartphone directing you to switch to desktop"
    >
      <defs>
        <pattern id="mg-grid" width="16" height="16" patternUnits="userSpaceOnUse">
          <circle cx="1.5" cy="1.5" r="0.9" fill="var(--border-strong)" opacity="0.45" />
        </pattern>
        <linearGradient id="mg-screen-sheen" x1="46" y1="24" x2="254" y2="148" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="var(--text-primary)" stop-opacity="0.06" />
          <stop offset="45%" stop-color="var(--text-primary)" stop-opacity="0" />
          <stop offset="100%" stop-color="var(--text-primary)" stop-opacity="0.03" />
        </linearGradient>
        <linearGradient id="mg-stand-grad" x1="150" y1="152" x2="150" y2="180" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="var(--border-strong)" />
          <stop offset="100%" stop-color="var(--surface-muted)" />
        </linearGradient>
      </defs>

      {/* Subtle architectural dot grid & corner ticks */}
      <rect x="12" y="10" width="296" height="186" rx="12" fill="url(#mg-grid)" />
      <g stroke="var(--border-strong)" stroke-width="1.2" opacity="0.6" stroke-linecap="round">
        <path d="M22 24V18H28" />
        <path d="M298 24V18H292" />
        <path d="M22 182V188H28" />
        <path d="M298 182V188H292" />
      </g>

      {/* Ground horizon line */}
      <line x1="36" y1="181" x2="284" y2="181" stroke="var(--border)" stroke-width="1" />
      <ellipse cx="150" cy="181" rx="64" ry="3.5" fill="var(--text-primary)" opacity="0.09" />

      {/* Monitor stand */}
      <path d="M138 152H162L167 177H133L138 152Z" fill="url(#mg-stand-grad)" stroke="var(--border-strong)" stroke-width="1.2" stroke-linejoin="round" />
      <rect x="116" y="176" width="68" height="5" rx="2.5" fill="var(--surface-muted)" stroke="var(--border-strong)" stroke-width="1.2" />

      {/* Monitor outer chassis */}
      <rect x="42" y="22" width="216" height="132" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5" />

      {/* Screen bezel inner area */}
      <rect x="48" y="28" width="204" height="120" rx="6" fill="var(--bg)" stroke="var(--border)" stroke-width="1" />

      {/* Miniature Rsrch TopBar */}
      <rect x="52" y="32" width="196" height="14" rx="3" fill="var(--surface)" stroke="var(--border-subtle)" stroke-width="0.8" />
      <circle cx="59" cy="39" r="2.6" fill="var(--text-primary)" />
      <circle cx="62" cy="39" r="2.2" fill="var(--surface)" stroke="var(--text-primary)" stroke-width="0.9" />
      <rect x="118" y="35.5" width="64" height="7" rx="3" fill="var(--surface-subtle)" stroke="var(--border)" stroke-width="0.7" />
      <rect x="228" y="36" width="15" height="6" rx="3" fill="var(--brand)" />

      {/* Miniature Left Sidebar (Workspaces tree) */}
      <rect x="52" y="49" width="36" height="95" rx="3.5" fill="var(--surface)" stroke="var(--border)" stroke-width="0.8" />
      <rect x="56" y="54" width="18" height="3" rx="1.5" fill="var(--text-tertiary)" opacity="0.7" />
      <rect x="56" y="61" width="26" height="4" rx="1.5" fill="var(--surface-muted)" />
      <line x1="59" y1="68" x2="59" y2="87" stroke="var(--border-strong)" stroke-width="0.8" />
      <rect x="62" y="70" width="21" height="2.8" rx="1.4" fill="var(--text-secondary)" opacity="0.6" />
      <rect x="62" y="76" width="18" height="2.8" rx="1.4" fill="var(--text-primary)" opacity="0.85" />
      <rect x="62" y="82" width="20" height="2.8" rx="1.4" fill="var(--text-tertiary)" opacity="0.5" />
      <rect x="56" y="92" width="24" height="4" rx="1.5" fill="var(--surface-subtle)" />
      <rect x="62" y="100" width="17" height="2.8" rx="1.4" fill="var(--text-tertiary)" opacity="0.45" />

      {/* Miniature Center-Left PDF Viewer */}
      <rect x="91" y="49" width="70" height="95" rx="3.5" fill="var(--surface)" stroke="var(--border)" stroke-width="0.8" />
      <line x1="91" y1="59" x2="161" y2="59" stroke="var(--border-subtle)" stroke-width="0.8" />
      <rect x="96" y="52.5" width="24" height="3" rx="1.5" fill="var(--text-secondary)" opacity="0.7" />
      <rect x="145" y="52.5" width="11" height="3" rx="1.5" fill="var(--surface-muted)" />

      {/* Paper page inside PDF viewer */}
      <rect x="98" y="64" width="56" height="74" rx="2" fill="var(--surface-subtle)" stroke="var(--border)" stroke-width="0.7" />
      <rect x="106" y="70" width="40" height="3.5" rx="1.5" fill="var(--text-primary)" opacity="0.8" />
      <rect x="113" y="76" width="26" height="2" rx="1" fill="var(--text-tertiary)" opacity="0.6" />

      {/* Two-column paper text + equation block */}
      <rect x="103" y="83" width="21" height="2" rx="1" fill="var(--text-secondary)" opacity="0.45" />
      <rect x="103" y="87" width="19" height="2" rx="1" fill="var(--text-secondary)" opacity="0.45" />
      <rect x="103" y="91" width="21" height="2" rx="1" fill="var(--text-secondary)" opacity="0.45" />
      <rect x="128" y="83" width="21" height="2" rx="1" fill="var(--text-secondary)" opacity="0.45" />
      <rect x="128" y="87" width="18" height="2" rx="1" fill="var(--text-secondary)" opacity="0.45" />
      <rect x="128" y="91" width="21" height="2" rx="1" fill="var(--text-secondary)" opacity="0.45" />

      {/* Highlighted figure / math box */}
      <rect x="103" y="98" width="46" height="16" rx="2" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="0.7" />
      <path d="M108 110L116 104L123 108L133 102L144 107" stroke="var(--text-primary)" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" opacity="0.75" />

      <rect x="103" y="119" width="46" height="2" rx="1" fill="var(--text-secondary)" opacity="0.4" />
      <rect x="103" y="123" width="38" height="2" rx="1" fill="var(--text-secondary)" opacity="0.4" />
      <rect x="103" y="127" width="42" height="2" rx="1" fill="var(--text-secondary)" opacity="0.4" />

      {/* Miniature Center-Right LaTeX / Notes Editor */}
      <rect x="164" y="49" width="70" height="95" rx="3.5" fill="var(--surface)" stroke="var(--border)" stroke-width="0.8" />
      <line x1="164" y1="59" x2="234" y2="59" stroke="var(--border-subtle)" stroke-width="0.8" />
      <rect x="169" y="52.5" width="22" height="3" rx="1.5" fill="var(--text-primary)" opacity="0.75" />
      <rect x="218" y="52" width="11" height="4" rx="2" fill="var(--brand)" opacity="0.85" />

      {/* Code / LaTeX lines */}
      <rect x="169" y="66" width="18" height="2.5" rx="1.2" fill="var(--text-primary)" opacity="0.75" />
      <rect x="190" y="66" width="26" height="2.5" rx="1.2" fill="var(--text-tertiary)" opacity="0.55" />
      <rect x="169" y="73" width="48" height="2.2" rx="1.1" fill="var(--text-secondary)" opacity="0.45" />
      <rect x="169" y="79" width="39" height="2.2" rx="1.1" fill="var(--text-secondary)" opacity="0.45" />

      {/* Rendered equation card inside editor */}
      <rect x="169" y="86" width="60" height="16" rx="2.5" fill="var(--surface-subtle)" stroke="var(--border)" stroke-width="0.7" />
      <text x="199" y="97" text-anchor="middle" fill="var(--text-primary)" font-family="var(--font-mono)" font-size="8.5" opacity="0.85">
        ∑ f(x) dx
      </text>

      <rect x="169" y="108" width="44" height="2.2" rx="1.1" fill="var(--text-secondary)" opacity="0.45" />
      <rect x="169" y="114" width="52" height="2.2" rx="1.1" fill="var(--text-secondary)" opacity="0.45" />
      <rect x="169" y="120" width="28" height="2.2" rx="1.1" fill="var(--text-secondary)" opacity="0.45" />
      {/* Blinking editor caret */}
      <rect class="mobile-gate-caret" x="200" y="118.5" width="1.6" height="5.5" rx="0.8" fill="var(--brand)" />

      {/* Miniature Right Dock Rail */}
      <rect x="237" y="49" width="11" height="95" rx="3" fill="var(--surface)" stroke="var(--border)" stroke-width="0.8" />
      <rect x="240" y="55" width="5" height="5" rx="1.5" fill="var(--brand)" />
      <rect x="240" y="64" width="5" height="5" rx="1.5" fill="var(--surface-muted)" />
      <rect x="240" y="73" width="5" height="5" rx="1.5" fill="var(--surface-muted)" />
      <rect x="240" y="82" width="5" height="5" rx="1.5" fill="var(--surface-muted)" />

      {/* Subtle glass sheen over screen */}
      <rect x="48" y="28" width="204" height="120" rx="6" fill="url(#mg-screen-sheen)" pointer-events="none" />

      {/* Curved dashed transfer cue from phone to desktop */}
      <path
        class="mobile-gate-arc"
        d="M276 116C276 92 269 78 259 74"
        stroke="var(--text-secondary)"
        stroke-width="1.4"
        stroke-dasharray="3.5 3.5"
        stroke-linecap="round"
      />
      <path
        d="M262.5 70.5L257.5 73.5L261.5 78"
        stroke="var(--text-secondary)"
        stroke-width="1.4"
        stroke-linecap="round"
        stroke-linejoin="round"
      />

      {/* Foreground Smartphone (dimmed / too narrow) */}
      <g>
        <ellipse cx="276" cy="181" rx="17" ry="2.5" fill="var(--text-primary)" opacity="0.1" />
        <rect x="259" y="122" width="34" height="58" rx="6.5" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.4" />
        <rect x="262.5" y="128" width="27" height="45" rx="3" fill="var(--surface-subtle)" stroke="var(--border)" stroke-width="0.8" />
        {/* Speaker pill */}
        <rect x="271.5" y="124.5" width="9" height="1.6" rx="0.8" fill="var(--border-strong)" />
        {/* Home bar */}
        <rect x="271" y="175.8" width="10" height="1.6" rx="0.8" fill="var(--border-strong)" />
        {/* Tiny cramped lines + subtle diagonal slash inside phone */}
        <rect x="266" y="134" width="20" height="2.2" rx="1" fill="var(--text-tertiary)" opacity="0.45" />
        <rect x="266" y="139" width="14" height="2.2" rx="1" fill="var(--text-tertiary)" opacity="0.35" />
        <circle cx="276" cy="156" r="8" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.2" />
        <line x1="271.5" y1="151.5" x2="280.5" y2="160.5" stroke="var(--text-secondary)" stroke-width="1.4" stroke-linecap="round" />
      </g>
    </svg>
  );
}

export function MobileDesktopGate() {
  let dialogRef: HTMLDialogElement | undefined;
  const [isMobile, setIsMobile] = createSignal(
    typeof window !== 'undefined' ? window.matchMedia(MOBILE_QUERY).matches : false,
  );

  onMount(() => {
    const mq = window.matchMedia(MOBILE_QUERY);
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener('change', update);
    onCleanup(() => mq.removeEventListener('change', update));
  });

  createEffect(() => {
    const dialog = dialogRef;
    if (!dialog) return;
    if (isMobile()) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  });

  const handleCancel = (e: Event) => {
    if (isMobile()) e.preventDefault();
  };

  const handleClose = () => {
    const dialog = dialogRef;
    if (dialog && isMobile() && !dialog.open) {
      dialog.showModal();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      class="mobile-gate-dialog"
      aria-labelledby="mobile-gate-title"
      aria-describedby="mobile-gate-desc"
      onCancel={handleCancel}
      onClose={handleClose}
      {...({ closedby: 'none' } as Record<string, string>)}
    >
      <div class="mobile-gate-card">
        <div class="mobile-gate-brand">
          <span class="mobile-gate-brand-left">
            <IconLogo size={18} />
            <strong>Rsrch</strong>
          </span>
          <span class="mobile-gate-badge">Desktop only</span>
        </div>

        <div class="mobile-gate-stage">
          <DesktopWorkspaceIllustration />
        </div>

        <div class="mobile-gate-copy">
          <h1 id="mobile-gate-title" class="mobile-gate-title" tabIndex={-1}>
            Built for desktop
          </h1>
          <p id="mobile-gate-desc" class="mobile-gate-desc">
            Rsrch’s PDF reader, LaTeX editor, and multi-pane workspace need a larger screen.
            Please open this page on a desktop or laptop to continue.
          </p>
          <p class="mobile-gate-hint">
            Desktop or laptop browser required · 768px+
          </p>
        </div>
      </div>
    </dialog>
  );
}
