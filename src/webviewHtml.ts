import {
  AiProviderId,
  AtomicCommitGroup,
  CommitStyle,
  ConcreteProviderId,
  LocalCliStatus,
} from './aiCommitEngine';
import { GitRepoSnapshot } from './gitService';
import { RepoSecurityReport } from './privacyGuard';

export interface GitPulseWebviewPayload {
  repos: Array<{ root: string; name: string }>;
  uninitializedFolders: Array<{ root: string; name: string }>;
  selectedRepoRoot: string | null;
  snapshot: GitRepoSnapshot | null;
  security: RepoSecurityReport | null;
  atomicGroups: AtomicCommitGroup[];
  clis: Record<ConcreteProviderId, LocalCliStatus>;
  aiProvider: AiProviderId;
  commitStyle: CommitStyle;
  privacyRedactSecrets: boolean;
  runPreCommitCheck: boolean;
  busyAction: string | null;
  lastSuggestion: {
    subject: string;
    body: string;
    providerUsed: ConcreteProviderId;
    redactionCount: number;
    promptTokens: number;
    redactedPromptPreview: string;
    fallbackReason?: string;
    nonceId: number;
  } | null;
  statusBanner: { kind: 'info' | 'success' | 'warn' | 'error'; text: string } | null;
  workspaceTrusted: boolean;
}

export function buildGitPulseWebviewHtml(nonce: string): string {
  return `<!DOCTYPE html>
<html lang="en" data-astryx-theme="neutral">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';" />
  <title>Git Pulse AI</title>
  <style nonce="${nonce}">
    :root {
      color-scheme: light dark;
      --font-sans: 'Figtree', var(--vscode-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
      --font-mono: var(--vscode-editor-font-family, ui-monospace, "SF Mono", "JetBrains Mono", Consolas, monospace);
      --font-size-xs: 0.75rem;
      --font-size-sm: 0.8125rem;
      --font-size-base: 0.875rem;
      --font-size-md: 1rem;

      --radius-inner: 0.375rem;
      --radius-element: 0.625rem;
      --radius-container: 0.75rem;
      --radius-full: 9999px;

      --size-element-sm: 32px;
      --size-element-md: 36px;

      --motion-fast: 125ms cubic-bezier(0.2, 0, 0, 1);
    }

    body.vscode-light, :root {
      --color-background-body: var(--vscode-sideBar-background, #f1f1f1);
      --color-background-surface: var(--vscode-editor-background, #ffffff);
      --color-background-card: var(--vscode-editor-background, #ffffff);
      --color-background-code: #fafafa;

      --color-accent: #1b1b1b;
      --color-on-accent: #ffffff;
      --color-neutral: rgba(0, 0, 0, 0.06);
      --color-overlay-hover: rgba(0, 0, 0, 0.05);

      --color-text-primary: var(--vscode-foreground, #000000);
      --color-text-secondary: var(--vscode-descriptionForeground, #474747);
      --color-text-disabled: #919191;

      --color-border: rgba(0, 0, 0, 0.08);
      --color-border-emphasized: #d4d4d4;

      --color-info: #0074e2;
      --color-background-blue: #dcebff;
      --color-text-blue: #004c99;

      --color-success: #198100;
      --color-background-green: #dff5d8;
      --color-text-green: #145e00;

      --color-warning: #ffce2f;
      --color-background-yellow: #fff3c4;
      --color-text-yellow: #6e4e00;

      --color-error: #c9303a;
      --color-error-muted: #ffc4be;
      --color-on-error-muted: #76000c;
      --color-background-red: #ffd8d4;
      --color-text-red: #8a0011;

      --shadow-low: 0 1px 2px rgba(0, 0, 0, 0.04);
    }

    body.vscode-dark, body.vscode-high-contrast {
      --color-background-body: var(--vscode-sideBar-background, #1b1b1b);
      --color-background-surface: #262626;
      --color-background-card: #222222;
      --color-background-code: #141414;

      --color-accent: #f1f1f1;
      --color-on-accent: #111111;
      --color-neutral: rgba(255, 255, 255, 0.09);
      --color-overlay-hover: rgba(255, 255, 255, 0.06);

      --color-text-primary: var(--vscode-foreground, #ffffff);
      --color-text-secondary: var(--vscode-descriptionForeground, #9e9e9e);
      --color-text-disabled: #5c5c5c;

      --color-border: rgba(255, 255, 255, 0.10);
      --color-border-emphasized: #525252;

      --color-info: #6d9cfe;
      --color-background-blue: rgba(109, 156, 254, 0.18);
      --color-text-blue: #b4cdff;

      --color-success: #64af4c;
      --color-background-green: rgba(100, 175, 76, 0.20);
      --color-text-green: #9be084;

      --color-warning: #ffce2f;
      --color-background-yellow: rgba(255, 206, 47, 0.18);
      --color-text-yellow: #ffe07d;

      --color-error: #ff705d;
      --color-error-muted: rgba(255, 112, 93, 0.22);
      --color-on-error-muted: #ffaea7;
      --color-background-red: rgba(255, 112, 93, 0.20);
      --color-text-red: #ffaea7;

      --shadow-low: 0 2px 6px rgba(0, 0, 0, 0.28), inset 0 0 0 1px rgba(255, 255, 255, 0.07);
    }

    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after {
        transition-duration: 0.01ms !important;
        animation-duration: 0.01ms !important;
      }
    }

    * { box-sizing: border-box; }

    body {
      margin: 0;
      padding: 12px;
      background: var(--color-background-body);
      color: var(--color-text-primary);
      font-family: var(--font-sans);
      font-size: var(--font-size-base);
      line-height: 1.45;
      -webkit-font-smoothing: antialiased;
    }

    .tabular { font-variant-numeric: tabular-nums; }
    .mono { font-family: var(--font-mono); }

    .icon {
      width: 15px;
      height: 15px;
      stroke: currentColor;
      stroke-width: 1.75;
      stroke-linecap: round;
      stroke-linejoin: round;
      fill: none;
      flex-shrink: 0;
    }

    .icon-sm { width: 13px; height: 13px; }

    @keyframes spin { to { transform: rotate(360deg); } }
    .spin { animation: spin 0.9s linear infinite; }

    .shell {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .top-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .brand-title {
      font-size: var(--font-size-xs);
      font-weight: 700;
      letter-spacing: 0.04em;
      color: var(--color-text-secondary);
      text-transform: uppercase;
    }

    .btn-row {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }

    .full-width { width: 100%; }

    button {
      font-family: var(--font-sans);
      font-size: var(--font-size-xs);
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
      height: var(--size-element-sm);
      padding: 0 11px;
      border-radius: var(--radius-element);
      border: 1px solid transparent;
      transition: background var(--motion-fast), opacity var(--motion-fast);
      white-space: nowrap;
    }

    button:focus-visible, input:focus-visible, textarea:focus-visible, select:focus-visible {
      outline: 2px solid var(--vscode-focusBorder, var(--color-info));
      outline-offset: 1px;
    }

    button:disabled { opacity: 0.48; cursor: not-allowed; }

    .btn-primary {
      background: var(--color-accent);
      color: var(--color-on-accent);
      flex: 1;
    }
    .btn-primary:hover:not(:disabled) { opacity: 0.9; }

    .btn-secondary {
      background: transparent;
      border-color: var(--color-border-emphasized);
      color: var(--color-text-primary);
    }
    .btn-secondary:hover:not(:disabled) { background: var(--color-overlay-hover); }

    .btn-ghost {
      background: transparent;
      color: var(--color-text-secondary);
      height: 26px;
      padding: 0 7px;
      border-radius: var(--radius-inner);
      font-weight: 500;
    }
    .btn-ghost:hover:not(:disabled) {
      background: var(--color-overlay-hover);
      color: var(--color-text-primary);
    }

    .card {
      background: var(--color-background-card);
      border: 1px solid var(--color-border);
      border-radius: var(--radius-container);
      padding: 12px;
      box-shadow: var(--shadow-low);
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .card-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }

    .card-title {
      font-size: var(--font-size-xs);
      font-weight: 700;
      color: var(--color-text-secondary);
      text-transform: uppercase;
      letter-spacing: 0.02em;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }

    .badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 7px;
      border-radius: var(--radius-full);
      font-size: 11px;
      font-weight: 600;
      background: var(--color-neutral);
      color: var(--color-text-secondary);
    }

    .badge-green { background: var(--color-background-green); color: var(--color-text-green); }
    .badge-blue { background: var(--color-background-blue); color: var(--color-text-blue); }
    .badge-warn { background: var(--color-background-yellow); color: var(--color-text-yellow); }
    .badge-red { background: var(--color-background-red); color: var(--color-text-red); }

    .privacy-strip {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 9px 11px;
      border-radius: var(--radius-container);
      border: 1px solid var(--color-border);
      background: var(--color-background-card);
    }

    .privacy-headline {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-size: 11.5px;
      font-weight: 600;
    }

    .cli-row {
      display: flex;
      align-items: center;
      gap: 5px;
      flex-wrap: wrap;
    }

    .cli-pill {
      font-family: var(--font-mono);
      font-size: 10.5px;
      padding: 1px 6px;
      border-radius: var(--radius-full);
      background: var(--color-neutral);
      color: var(--color-text-disabled);
    }

    .cli-pill.ready {
      background: var(--color-background-green);
      color: var(--color-text-green);
    }

    .branch-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }

    .branch-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-family: var(--font-mono);
      font-size: var(--font-size-sm);
      font-weight: 700;
      padding: 4px 10px;
      border-radius: var(--radius-inner);
      background: var(--color-background-surface);
      border: 1px solid var(--color-border-emphasized);
      cursor: pointer;
    }

    input[type="text"], textarea, select {
      width: 100%;
      border-radius: var(--radius-element);
      border: 1px solid var(--color-border-emphasized);
      background: var(--color-background-surface);
      color: var(--color-text-primary);
      font-family: var(--font-sans);
      font-size: var(--font-size-sm);
      padding: 6px 10px;
    }

    input[type="text"], select {
      height: var(--size-element-sm);
      padding: 0 9px;
    }

    textarea {
      min-height: 76px;
      resize: vertical;
      line-height: 1.4;
    }

    .composer-controls {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 6px;
    }

    .subject-meta {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 11px;
      color: var(--color-text-secondary);
    }

    .check-row {
      display: flex;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
      font-size: var(--font-size-xs);
      color: var(--color-text-secondary);
    }

    .check-label {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      cursor: pointer;
      user-select: none;
    }

    .check-label input[type="checkbox"] {
      margin: 0;
      accent-color: var(--color-accent);
    }

    .finding-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .finding-item {
      padding: 8px 9px;
      border-radius: var(--radius-inner);
      border: 1px solid var(--color-border);
      background: var(--color-background-surface);
      display: flex;
      flex-direction: column;
      gap: 5px;
      font-size: var(--font-size-xs);
    }

    .finding-item.blocker {
      border-color: var(--color-error);
      background: var(--color-background-red);
      color: var(--color-text-red);
    }

    .finding-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-weight: 600;
    }

    .file-list {
      display: flex;
      flex-direction: column;
      gap: 3px;
      max-height: 230px;
      overflow-y: auto;
    }

    .file-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding: 5px 7px;
      border-radius: var(--radius-inner);
      font-size: var(--font-size-xs);
    }

    .file-row:hover { background: var(--color-overlay-hover); }

    .file-left {
      display: flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
      flex: 1;
    }

    .file-left input[type="checkbox"] {
      margin: 0;
      accent-color: var(--color-accent);
      flex-shrink: 0;
    }

    .status-code {
      font-family: var(--font-mono);
      font-size: 10.5px;
      font-weight: 700;
      width: 16px;
      text-align: center;
      flex-shrink: 0;
    }
    .status-A { color: var(--color-success); }
    .status-M { color: var(--color-info); }
    .status-D, .status-U { color: var(--color-error); }
    .status-Q { color: var(--color-text-secondary); }

    .file-path {
      font-family: var(--font-mono);
      font-size: 11.5px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      cursor: pointer;
    }
    .file-path:hover { text-decoration: underline; }

    .file-right {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }

    .diff-stat {
      font-family: var(--font-mono);
      font-size: 10.5px;
      display: inline-flex;
      gap: 4px;
    }
    .stat-add { color: var(--color-success); }
    .stat-del { color: var(--color-error); }

    .code-drawer {
      background: var(--color-background-code);
      border: 1px solid var(--color-border);
      border-radius: var(--radius-inner);
      padding: 8px;
      font-family: var(--font-mono);
      font-size: 10.5px;
      color: var(--color-text-secondary);
      max-height: 160px;
      overflow: auto;
      white-space: pre-wrap;
      word-break: break-word;
    }

    .group-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 8px;
      border-radius: var(--radius-inner);
      background: var(--color-background-surface);
      border: 1px solid var(--color-border);
      font-size: var(--font-size-xs);
    }

    .commit-log {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .log-row {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px;
      font-size: 11.5px;
    }

    .log-left {
      display: flex;
      align-items: baseline;
      gap: 6px;
      min-width: 0;
    }

    .log-hash {
      font-family: var(--font-mono);
      font-size: 10.5px;
      color: var(--color-info);
      flex-shrink: 0;
    }

    .log-subj {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .log-time {
      font-size: 10.5px;
      color: var(--color-text-secondary);
      white-space: nowrap;
      flex-shrink: 0;
    }

    .banner {
      padding: 8px 10px;
      border-radius: var(--radius-inner);
      font-size: var(--font-size-xs);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .banner-info { background: var(--color-background-blue); color: var(--color-text-blue); }
    .banner-success { background: var(--color-background-green); color: var(--color-text-green); }
    .banner-warn { background: var(--color-background-yellow); color: var(--color-text-yellow); }
    .banner-error { background: var(--color-background-red); color: var(--color-text-red); }
  </style>
</head>
<body>
  <div id="app" class="shell"></div>

  <script nonce="${nonce}">
    (function () {
      const vscode = acquireVsCodeApi();

      let state = {
        repos: [],
        uninitializedFolders: [],
        selectedRepoRoot: null,
        snapshot: null,
        security: null,
        atomicGroups: [],
        clis: {},
        aiProvider: 'auto',
        commitStyle: 'conventional',
        privacyRedactSecrets: true,
        runPreCommitCheck: true,
        busyAction: null,
        lastSuggestion: null,
        statusBanner: null,
        workspaceTrusted: true
      };

      let ui = {
        subject: '',
        body: '',
        amend: false,
        runHooks: true,
        overrideBlocker: false,
        branchDrawerOpen: false,
        aiOptionsOpen: false,
        newBranchName: '',
        showPromptPreview: false,
        lastAppliedNonceId: 0
      };

      const ICONS = {
        branch: '<svg class="icon" viewBox="0 0 24 24"><line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg>',
        refresh: '<svg class="icon icon-sm" viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>',
        spin: '<svg class="icon icon-sm spin" viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>',
        sparkle: '<svg class="icon icon-sm" viewBox="0 0 24 24"><path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/></svg>',
        shield: '<svg class="icon icon-sm" viewBox="0 0 24 24"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
        upload: '<svg class="icon icon-sm" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>',
        download: '<svg class="icon icon-sm" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
        check: '<svg class="icon icon-sm" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>',
        eyeOff: '<svg class="icon icon-sm" viewBox="0 0 24 24"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><line x1="1" y1="1" x2="23" y2="23"/></svg>'
      };

      function esc(str) {
        return String(str ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      }

      function renderFileRow(f, isStagedSection) {
        const codeClass = f.status === '?' ? 'status-Q' : ('status-' + f.status);
        const labelCode = f.status === '?' ? 'U' : f.status;
        const statHtml = (f.additions || f.deletions)
          ? \`<span class="diff-stat tabular"><span class="stat-add">+\${f.additions}</span><span class="stat-del">-\${f.deletions}</span></span>\`
          : '';

        const ignoreBtn = (!isStagedSection && f.untracked)
          ? \`<button type="button" class="btn-ghost" data-action="ignore-file" data-pattern="\${esc(f.suggestedIgnorePattern)}" title="Add \${esc(f.suggestedIgnorePattern)} to .gitignore">+ .gitignore</button>\`
          : '';

        return \`
          <div class="file-row">
            <div class="file-left">
              <input type="checkbox" data-action="\${isStagedSection ? 'unstage-one' : 'stage-one'}" data-path="\${esc(f.path)}" \${isStagedSection ? 'checked' : ''} />
              <span class="status-code \${codeClass}">\${esc(labelCode)}</span>
              <span class="file-path" data-action="open-diff" data-path="\${esc(f.path)}" data-staged="\${isStagedSection ? '1' : '0'}" title="\${esc(f.path)}">\${esc(f.path)}</span>
            </div>
            <div class="file-right">
              \${statHtml}
              \${ignoreBtn}
            </div>
          </div>
        \`;
      }

      function render() {
        const root = document.getElementById('app');
        if (!root) return;

        const snap = state.snapshot;
        const sec = state.security;
        const busy = Boolean(state.busyAction);

        if (!snap) {
          const bannerHtml = state.statusBanner ? \`
            <div class="banner banner-\${esc(state.statusBanner.kind)}">
              <span>\${esc(state.statusBanner.text)}</span>
              <button type="button" class="btn-ghost" data-action="dismiss-banner">×</button>
            </div>
          \` : '';

          const initFoldersHtml = (state.uninitializedFolders && state.uninitializedFolders.length > 0)
            ? state.uninitializedFolders.map((f) => \`
                <div class="group-row">
                  <div>
                    <div><strong>\${esc(f.name)}</strong></div>
                    <div class="mono subject-meta">\${esc(f.root)}</div>
                  </div>
                  <button type="button" class="btn-secondary" data-action="init-repo" data-root="\${esc(f.root)}">git init</button>
                </div>
              \`).join('')
            : '<span class="subject-meta">Open a project folder in VS Code to view branches, stage files, and commit.</span>';

          root.innerHTML = \`
            <header class="top-bar">
              <span class="brand-title">Git Pulse</span>
              <button type="button" class="btn-secondary" data-action="refresh">\${ICONS.refresh}<span>Refresh</span></button>
            </header>
            \${bannerHtml}
            <div class="card">
              <span class="card-title">Initialize or Open Git Repository</span>
              <span class="subject-meta">This folder is not initialized with Git yet. Initialize it in one click or open an existing repository:</span>
              \${initFoldersHtml}
            </div>
          \`;
          return;
        }

        const installedCliNames = ['codex', 'claude', 'gemini'].filter((id) => state.clis[id] && state.clis[id].installed);
        const aiOptionsHtml = ui.aiOptionsOpen ? \`
          <div class="privacy-strip">
            <div class="privacy-headline">
              <span>\${ICONS.shield} Zero Cloud Backend • Local CLI over stdin or Offline</span>
            </div>
            <div class="composer-controls">
              <select data-change="set-provider" title="Commit Suggestion Engine">
                <option value="auto" \${state.aiProvider === 'auto' ? 'selected' : ''}>Auto (\${installedCliNames.length > 0 ? installedCliNames[0] + ' CLI' : 'Local Built-in'})</option>
                <option value="offline" \${state.aiProvider === 'offline' ? 'selected' : ''}>Local Built-in (No AI CLI needed)</option>
                <option value="codex" \${state.aiProvider === 'codex' ? 'selected' : ''}>Codex CLI\${state.clis.codex && state.clis.codex.installed ? ' ✓' : ''}</option>
                <option value="claude" \${state.aiProvider === 'claude' ? 'selected' : ''}>Claude Code CLI\${state.clis.claude && state.clis.claude.installed ? ' ✓' : ''}</option>
                <option value="gemini" \${state.aiProvider === 'gemini' ? 'selected' : ''}>Gemini CLI\${state.clis.gemini && state.clis.gemini.installed ? ' ✓' : ''}</option>
              </select>
              <select data-change="set-style" title="Commit Message Style">
                <option value="conventional" \${state.commitStyle === 'conventional' ? 'selected' : ''}>Conventional</option>
                <option value="concise" \${state.commitStyle === 'concise' ? 'selected' : ''}>Concise (1-line)</option>
                <option value="detailed" \${state.commitStyle === 'detailed' ? 'selected' : ''}>Detailed (+Bullets)</option>
              </select>
            </div>
          </div>
        \` : '';

        const repoSelectHtml = state.repos.length > 1 ? \`
          <select data-change="select-repo">
            \${state.repos.map((r) => \`<option value="\${esc(r.root)}" \${r.root === state.selectedRepoRoot ? 'selected' : ''}>\${esc(r.name)}</option>\`).join('')}
          </select>
        \` : '';

        const syncBadge = snap.upstream
          ? \`<span class="badge tabular" title="Upstream: \${esc(snap.upstream)}">\${esc(snap.upstream)} • ↑\${snap.ahead} ↓\${snap.behind}</span>\`
          : \`<span class="badge badge-warn">No upstream (will push -u)</span>\`;

        const branchDrawerHtml = ui.branchDrawerOpen ? \`
          <div class="card-header">
            <select data-change="switch-branch">
              \${snap.branches.map((b) => \`<option value="\${esc(b)}" \${b === snap.branch ? 'selected' : ''}>\${esc(b)}</option>\`).join('')}
            </select>
            <div class="btn-row full-width">
              <input type="text" data-input="newBranchName" value="\${esc(ui.newBranchName)}" placeholder="feat/new-branch-name" />
              <button type="button" class="btn-secondary" data-action="create-branch">Create &amp; Switch</button>
            </div>
          </div>
        \` : '';

        // Security & .gitignore Shield Card
        let shieldBadge = '<span class="badge badge-green">Clean • .gitignore OK</span>';
        if (sec && sec.blockerCount > 0) {
          shieldBadge = \`<span class="badge badge-red">\${sec.blockerCount} Secret / Conflict Blocker(s)</span>\`;
        } else if (sec && sec.warningCount > 0) {
          shieldBadge = \`<span class="badge badge-warn">\${sec.warningCount} .gitignore Advisory</span>\`;
        }

        const findingsHtml = (sec && sec.findings && sec.findings.length > 0) ? \`
          <div class="finding-list">
            \${sec.findings.map((f) => \`
              <div class="finding-item \${f.severity === 'blocker' ? 'blocker' : ''}">
                <div class="finding-top">
                  <span>\${esc(f.title)}</span>
                  <div class="btn-row">
                    \${f.suggestedIgnorePattern ? \`
                      <button type="button" class="btn-ghost" data-action="fix-ignore" data-file="\${esc(f.filePath)}" data-pattern="\${esc(f.suggestedIgnorePattern)}">+ .gitignore (\${esc(f.suggestedIgnorePattern)})</button>
                    \` : ''}
                    \${f.canUntrackCached ? \`
                      <button type="button" class="btn-ghost" data-action="untrack-cached" data-file="\${esc(f.filePath)}">Untrack (--cached)</button>
                    \` : ''}
                  </div>
                </div>
                <span>\${esc(f.detail)}</span>
              </div>
            \`).join('')}
          </div>
        \` : '';

        const hasBlockers = Boolean(sec && sec.blockerCount > 0 && state.runPreCommitCheck);
        const canCommit =
          !busy &&
          ui.subject.trim().length > 0 &&
          (snap.stagedFiles.length > 0 || ui.amend) &&
          (!hasBlockers || ui.overrideBlocker);

        const lastSug = state.lastSuggestion;
        const providerLabel = lastSug
          ? (lastSug.providerUsed === 'offline' ? 'local analyzer' : lastSug.providerUsed + ' CLI')
          : '';
        const privacyMetaHtml = lastSug ? \`
          <div class="subject-meta tabular">
            <span>Suggested via <strong>\${esc(providerLabel)}</strong>\${lastSug.redactionCount > 0 ? ' • <strong>' + lastSug.redactionCount + '</strong> secret(s) redacted' : ''}</span>
            \${lastSug.providerUsed !== 'offline' ? \`<button type="button" class="btn-ghost" data-action="toggle-prompt-preview">\${ui.showPromptPreview ? 'Hide Prompt' : 'Inspect Stdin'}</button>\` : ''}
          </div>
          \${ui.showPromptPreview ? \`<div class="code-drawer">\${esc(lastSug.redactedPromptPreview)}</div>\` : ''}
        \` : '';

        const splitGroupsHtml = state.atomicGroups && state.atomicGroups.length >= 2 ? \`
          <section class="card">
            <div class="card-header">
              <span class="card-title">Atomic Commit Splitter (\${state.atomicGroups.length} scopes)</span>
            </div>
            \${state.atomicGroups.map((g, idx) => \`
              <div class="group-row">
                <div>
                  <div><strong>\${esc(g.label)}</strong></div>
                  <div class="mono subject-meta">\${esc(g.suggestedSubject)}</div>
                </div>
                <button type="button" class="btn-secondary" data-action="apply-atomic-group" data-group-idx="\${idx}">Stage Group</button>
              </div>
            \`).join('')}
          </section>
        \` : '';

        root.innerHTML = \`
          <header class="top-bar">
            <span class="brand-title">Git Pulse</span>
            <div class="btn-row">
              <button type="button" class="btn-ghost" data-action="fetch" \${busy ? 'disabled' : ''} title="git fetch --prune">Fetch</button>
              <button type="button" class="btn-ghost" data-action="pull" \${busy ? 'disabled' : ''} title="git pull --autostash">\${ICONS.download}<span>Pull</span></button>
              <button type="button" class="btn-secondary" data-action="push" \${busy ? 'disabled' : ''} title="git push">\${ICONS.upload}<span>Push\${snap.ahead > 0 ? ' (' + snap.ahead + ')' : ''}</span></button>
              <button type="button" class="btn-ghost" data-action="refresh" \${busy ? 'disabled' : ''} title="Refresh">\${busy ? ICONS.spin : ICONS.refresh}</button>
            </div>
          </header>

          \${state.statusBanner ? \`
            <div class="banner banner-\${esc(state.statusBanner.kind)}">
              <span>\${esc(state.statusBanner.text)}</span>
              <button type="button" class="btn-ghost" data-action="dismiss-banner">×</button>
            </div>
          \` : ''}

          <section class="card">
            \${repoSelectHtml}
            <div class="branch-row">
              <button type="button" class="branch-pill" data-action="toggle-branch-drawer" title="Switch or create branch">
                \${ICONS.branch}
                <span>\${esc(snap.branch)}</span>
              </button>
              \${syncBadge}
            </div>
            \${branchDrawerHtml}
          </section>

          <section class="card">
            <div class="card-header">
              <span class="card-title tabular">Staged Changes (\${snap.stagedFiles.length})</span>
              \${snap.stagedFiles.length > 0 ? \`<button type="button" class="btn-ghost" data-action="unstage-all">Unstage All</button>\` : ''}
            </div>
            \${snap.stagedFiles.length === 0
              ? '<span class="subject-meta">Select files below or click Stage All to prepare your commit.</span>'
              : \`<div class="file-list">\${snap.stagedFiles.map((f) => renderFileRow(f, true)).join('')}</div>\`}
          </section>

          <section class="card">
            <div class="card-header">
              <span class="card-title tabular">Working Tree (\${snap.unstagedFiles.length})</span>
              \${snap.unstagedFiles.length > 0 ? \`<button type="button" class="btn-secondary" data-action="stage-all">Stage All (\${snap.unstagedFiles.length})</button>\` : ''}
            </div>
            \${snap.unstagedFiles.length === 0
              ? '<span class="subject-meta">Working tree clean.</span>'
              : \`<div class="file-list">\${snap.unstagedFiles.map((f) => renderFileRow(f, false)).join('')}</div>\`}
          </section>

          <section class="card">
            <div class="card-header">
              <span class="card-title">\${ICONS.shield}<span>Pre-Commit &amp; .gitignore Guard</span></span>
              \${shieldBadge}
            </div>
            \${findingsHtml || '<span class="subject-meta">No leaked secrets, conflict markers, or .gitignore issues detected.</span>'}
          </section>

          \${splitGroupsHtml}

          <section class="card">
            <div class="card-header">
              <span class="card-title">Commit &amp; Push</span>
              <div class="btn-row">
                <button type="button" class="btn-ghost" data-action="toggle-ai-options" title="Configure optional AI CLI or local commit style">AI Options</button>
                <button type="button" class="btn-secondary" data-action="suggest-commit" \${busy || (snap.stagedFiles.length === 0 && snap.unstagedFiles.length === 0) ? 'disabled' : ''} title="Suggest commit message (uses installed CLI or built-in local analyzer)">
                  \${state.busyAction === 'suggest' ? ICONS.spin : ICONS.sparkle}
                  <span>\${state.busyAction === 'suggest' ? 'Suggesting...' : 'Suggest'}</span>
                </button>
              </div>
            </div>

            \${aiOptionsHtml}
            \${privacyMetaHtml}

            <div>
              <input type="text" data-input="subject" value="\${esc(ui.subject)}" placeholder="Commit message (e.g. feat: add user profile)" />
              <div class="subject-meta tabular">
                <span>\${snap.stagedFiles.length} file(s) staged</span>
                <span>\${ui.subject.length}/72 chars</span>
              </div>
            </div>

            <textarea data-input="body" placeholder="Optional commit description...">\${esc(ui.body)}</textarea>

            <div class="check-row">
              <label class="check-label">
                <input type="checkbox" data-check="amend" \${ui.amend ? 'checked' : ''} />
                <span>Amend last</span>
              </label>
              <label class="check-label">
                <input type="checkbox" data-check="runHooks" \${ui.runHooks ? 'checked' : ''} />
                <span>Run git hooks\${snap.hasPreCommitHook ? ' (detected)' : ''}</span>
              </label>
              \${hasBlockers ? \`
                <label class="check-label">
                  <input type="checkbox" data-check="overrideBlocker" \${ui.overrideBlocker ? 'checked' : ''} />
                  <span>Override secret blocker</span>
                </label>
              \` : ''}
            </div>

            <div class="btn-row">
              <button type="button" class="btn-primary" data-action="commit-and-push" \${!canCommit ? 'disabled' : ''}>
                \${ICONS.upload}
                <span>Commit &amp; Push</span>
              </button>
              <button type="button" class="btn-secondary" data-action="commit-only" \${!canCommit ? 'disabled' : ''}>
                \${ICONS.check}
                <span>Commit</span>
              </button>
            </div>
          </section>

          \${snap.recentCommits.length > 0 ? \`
            <section class="card">
              <span class="card-title">Recent Commits</span>
              <div class="commit-log">
                \${snap.recentCommits.map((c) => \`
                  <div class="log-row">
                    <div class="log-left">
                      <span class="log-hash">\${esc(c.hash)}</span>
                      <span class="log-subj" title="\${esc(c.subject)}">\${esc(c.subject)}</span>
                    </div>
                    <span class="log-time">\${esc(c.relativeTime)}</span>
                  </div>
                \`).join('')}
              </div>
            </section>
          \` : ''}
        \`;
      }

      document.addEventListener('click', (e) => {
        const el = e.target.closest('[data-action]');
        if (!el) return;
        const action = el.getAttribute('data-action');

        if (action === 'refresh') {
          vscode.postMessage({ type: 'refresh' });
        } else if (action === 'init-repo') {
          const folderRoot = el.getAttribute('data-root');
          if (folderRoot) vscode.postMessage({ type: 'initRepo', repoRoot: folderRoot });
        } else if (action === 'toggle-ai-options') {
          ui.aiOptionsOpen = !ui.aiOptionsOpen;
          render();
        } else if (action === 'dismiss-banner') {
          state.statusBanner = null;
          render();
        } else if (action === 'toggle-branch-drawer') {
          ui.branchDrawerOpen = !ui.branchDrawerOpen;
          render();
        } else if (action === 'create-branch') {
          if (ui.newBranchName.trim()) {
            vscode.postMessage({ type: 'createBranch', branchName: ui.newBranchName.trim() });
            ui.newBranchName = '';
            ui.branchDrawerOpen = false;
          }
        } else if (action === 'fetch') {
          vscode.postMessage({ type: 'fetch' });
        } else if (action === 'pull') {
          vscode.postMessage({ type: 'pull' });
        } else if (action === 'push') {
          vscode.postMessage({ type: 'push' });
        } else if (action === 'stage-all') {
          vscode.postMessage({ type: 'stageAll' });
        } else if (action === 'unstage-all') {
          vscode.postMessage({ type: 'unstageAll' });
        } else if (action === 'ignore-file') {
          const pattern = el.getAttribute('data-pattern');
          if (pattern) vscode.postMessage({ type: 'addGitignore', pattern });
        } else if (action === 'fix-ignore') {
          const pattern = el.getAttribute('data-pattern');
          const filePath = el.getAttribute('data-file');
          if (pattern) vscode.postMessage({ type: 'addGitignore', pattern, unstageFile: filePath || undefined });
        } else if (action === 'untrack-cached') {
          const filePath = el.getAttribute('data-file');
          if (filePath) vscode.postMessage({ type: 'untrackCached', filePath });
        } else if (action === 'open-diff') {
          const filePath = el.getAttribute('data-path');
          const staged = el.getAttribute('data-staged') === '1';
          if (filePath) vscode.postMessage({ type: 'openDiff', filePath, staged });
        } else if (action === 'suggest-commit') {
          vscode.postMessage({ type: 'suggestCommit' });
        } else if (action === 'toggle-prompt-preview') {
          ui.showPromptPreview = !ui.showPromptPreview;
          render();
        } else if (action === 'apply-atomic-group') {
          const idx = Number(el.getAttribute('data-group-idx'));
          const grp = state.atomicGroups[idx];
          if (grp) {
            ui.subject = grp.suggestedSubject;
            vscode.postMessage({ type: 'stageOnlyGroup', files: grp.files });
            render();
          }
        } else if (action === 'commit-only' || action === 'commit-and-push') {
          vscode.postMessage({
            type: action === 'commit-and-push' ? 'commitAndPush' : 'commit',
            subject: ui.subject,
            body: ui.body,
            amend: ui.amend,
            runHooks: ui.runHooks
          });
          ui.subject = '';
          ui.body = '';
          ui.amend = false;
          ui.overrideBlocker = false;
        }
      });

      document.addEventListener('change', (e) => {
        const el = e.target;
        if (!el || !el.getAttribute) return;

        const action = el.getAttribute('data-action');
        if (action === 'stage-one') {
          const p = el.getAttribute('data-path');
          if (p) vscode.postMessage({ type: 'stageFiles', files: [p] });
          return;
        }
        if (action === 'unstage-one') {
          const p = el.getAttribute('data-path');
          if (p) vscode.postMessage({ type: 'unstageFiles', files: [p] });
          return;
        }

        const changeType = el.getAttribute('data-change');
        if (changeType === 'select-repo') {
          vscode.postMessage({ type: 'selectRepo', repoRoot: el.value });
        } else if (changeType === 'switch-branch') {
          vscode.postMessage({ type: 'switchBranch', branchName: el.value });
          ui.branchDrawerOpen = false;
        } else if (changeType === 'set-provider') {
          vscode.postMessage({ type: 'updateSetting', key: 'aiProvider', value: el.value });
        } else if (changeType === 'set-style') {
          vscode.postMessage({ type: 'updateSetting', key: 'commitStyle', value: el.value });
        }

        const checkKey = el.getAttribute('data-check');
        if (checkKey) {
          ui[checkKey] = Boolean(el.checked);
          if (checkKey === 'amend' && ui.amend && !ui.subject && state.snapshot && state.snapshot.lastSubject) {
            ui.subject = state.snapshot.lastSubject;
          }
          render();
        }
      });

      document.addEventListener('input', (e) => {
        const el = e.target;
        if (!el || !el.getAttribute) return;
        const inputKey = el.getAttribute('data-input');
        if (inputKey === 'subject') {
          ui.subject = el.value;
          // Update char count & button state without losing cursor
          const counter = document.querySelector('.subject-meta span:last-child');
          if (counter) counter.textContent = ui.subject.length + '/72 chars';
          const snap = state.snapshot;
          const sec = state.security;
          const hasBlockers = Boolean(sec && sec.blockerCount > 0 && state.runPreCommitCheck);
          const enabled = ui.subject.trim().length > 0 && snap && (snap.stagedFiles.length > 0 || ui.amend) && (!hasBlockers || ui.overrideBlocker);
          document.querySelectorAll('[data-action="commit-only"], [data-action="commit-and-push"]').forEach((b) => {
            b.disabled = !enabled;
          });
        } else if (inputKey === 'body') {
          ui.body = el.value;
        } else if (inputKey === 'newBranchName') {
          ui.newBranchName = el.value;
        }
      });

      window.addEventListener('message', (event) => {
        const msg = event.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'state') {
          state = msg.payload;
          if (state.lastSuggestion && state.lastSuggestion.nonceId !== ui.lastAppliedNonceId) {
            ui.lastAppliedNonceId = state.lastSuggestion.nonceId;
            ui.subject = state.lastSuggestion.subject;
            ui.body = state.lastSuggestion.body;
          }
          render();
        }
      });

      vscode.postMessage({ type: 'ready' });
    })();
  </script>
</body>
</html>`;
}
