import * as crypto from 'crypto';
import * as path from 'path';
import * as vscode from 'vscode';
import {
  AiCommitEngine,
  AiProviderId,
  CommitStyle,
  ConcreteProviderId,
  detectInstalledAiClis,
  suggestAtomicCommitGroups,
} from './aiCommitEngine';
import { discoverGitReposAsync, GitRepoSnapshot, GitService } from './gitService';
import { auditRepoSecurity, RepoSecurityReport } from './privacyGuard';
import { buildGitPulseWebviewHtml, GitPulseWebviewPayload } from './webviewHtml';

const VIEW_ID = 'git-pulse.dashboard';
const CMD_REFRESH = 'git-pulse.refresh';
const CMD_GENERATE = 'git-pulse.generateCommit';
const CMD_OPEN = 'git-pulse.openDashboard';

interface InboundWebviewMessage {
  type:
    | 'ready'
    | 'refresh'
    | 'initRepo'
    | 'selectRepo'
    | 'switchBranch'
    | 'createBranch'
    | 'fetch'
    | 'pull'
    | 'push'
    | 'stageFiles'
    | 'unstageFiles'
    | 'stageAll'
    | 'unstageAll'
    | 'stageOnlyGroup'
    | 'addGitignore'
    | 'untrackCached'
    | 'openDiff'
    | 'suggestCommit'
    | 'commit'
    | 'commitAndPush'
    | 'updateSetting';
  repoRoot?: string;
  branchName?: string;
  files?: string[];
  filePath?: string;
  pattern?: string;
  unstageFile?: string;
  staged?: boolean;
  subject?: string;
  body?: string;
  amend?: boolean;
  runHooks?: boolean;
  key?: string;
  value?: string;
}

class GitPulseController implements vscode.WebviewViewProvider, vscode.Disposable {
  private readonly gitService = new GitService();
  private readonly aiEngine = new AiCommitEngine();
  private readonly statusBarItem: vscode.StatusBarItem;
  private readonly disposables: vscode.Disposable[] = [];

  private repos: string[] = [];
  private selectedRepoRoot: string | null = null;
  private snapshot: GitRepoSnapshot | null = null;
  private security: RepoSecurityReport | null = null;
  private busyAction: string | null = null;
  private suggestionSeq = 0;
  private lastSuggestion: GitPulseWebviewPayload['lastSuggestion'] = null;
  private statusBanner: GitPulseWebviewPayload['statusBanner'] = null;

  private webviewView?: vscode.WebviewView;
  private refreshTimer?: NodeJS.Timeout;

  constructor() {
    this.statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 94);
    this.statusBarItem.name = 'Git Pulse AI';
    this.statusBarItem.command = CMD_OPEN;
    this.statusBarItem.show();

    this.registerWatchers();
  }

  public async initialize(): Promise<void> {
    await this.refreshState();
  }

  public resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.webviewView = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [],
    };

    const nonce = crypto.randomBytes(16).toString('base64');
    webviewView.webview.html = buildGitPulseWebviewHtml(nonce);

    const msgSub = webviewView.webview.onDidReceiveMessage((msg: InboundWebviewMessage) => {
      void this.handleMessage(msg);
    });
    const visSub = webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible) {
        void this.refreshState();
      }
    });
    const closeSub = webviewView.onDidDispose(() => {
      msgSub.dispose();
      visSub.dispose();
      closeSub.dispose();
      if (this.webviewView === webviewView) {
        this.webviewView = undefined;
      }
    });
  }

  public async openDashboard(): Promise<void> {
    await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
    await this.refreshState();
  }

  public async generateCommitFromCommand(): Promise<void> {
    await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
    await this.runSuggestCommit();
  }

  public async refreshState(): Promise<void> {
    const wsRoots = (vscode.workspace.workspaceFolders || []).map((f) => f.uri.fsPath);
    const activeDocUri = vscode.window.activeTextEditor?.document?.uri;
    const candidateDirs = [...wsRoots];
    if (activeDocUri && activeDocUri.scheme === 'file') {
      candidateDirs.push(path.dirname(activeDocUri.fsPath));
    }

    this.repos = await discoverGitReposAsync(candidateDirs);

    if (!this.selectedRepoRoot || !this.repos.includes(this.selectedRepoRoot)) {
      this.selectedRepoRoot = this.repos[0] || null;
    }

    if (!this.selectedRepoRoot) {
      this.snapshot = null;
      this.security = null;
      this.updateStatusBar();
      this.pushState();
      return;
    }

    try {
      const snap = await this.gitService.getRepoSnapshot(this.selectedRepoRoot);
      this.snapshot = snap;
      const rawStagedDiff =
        snap.stagedFiles.length > 0
          ? await this.gitService.getRawStagedDiff(this.selectedRepoRoot)
          : '';
      this.security = auditRepoSecurity(snap, rawStagedDiff);
    } catch (err) {
      this.snapshot = null;
      this.security = null;
      this.statusBanner = {
        kind: 'error',
        text: err instanceof Error ? err.message : String(err),
      };
    }

    this.updateStatusBar();
    this.pushState();
  }

  private async handleMessage(msg: InboundWebviewMessage): Promise<void> {
    const repo = this.selectedRepoRoot;

    try {
      switch (msg.type) {
        case 'ready':
        case 'refresh': {
          await this.refreshState();
          break;
        }

        case 'initRepo': {
          if (msg.repoRoot) {
            await this.withBusy('init', async () => {
              await this.gitService.initRepo(msg.repoRoot!, 'main');
              this.selectedRepoRoot = msg.repoRoot!;
              this.statusBanner = {
                kind: 'success',
                text: `Initialized Git repository in "${path.basename(msg.repoRoot!)}".`,
              };
            });
          }
          break;
        }

        case 'selectRepo': {
          if (msg.repoRoot) {
            this.selectedRepoRoot = msg.repoRoot;
            this.lastSuggestion = null;
            await this.refreshState();
          }
          break;
        }

        case 'switchBranch': {
          if (repo && msg.branchName) {
            await this.withBusy('branch', async () => {
              await this.gitService.switchBranch(repo, msg.branchName!);
              this.statusBanner = { kind: 'success', text: `Switched to branch "${msg.branchName}".` };
            });
          }
          break;
        }

        case 'createBranch': {
          if (repo && msg.branchName) {
            await this.withBusy('branch', async () => {
              await this.gitService.createBranch(repo, msg.branchName!);
              this.statusBanner = { kind: 'success', text: `Created and switched to "${msg.branchName}".` };
            });
          }
          break;
        }

        case 'fetch': {
          if (repo) {
            await this.withBusy('fetch', async () => {
              await this.gitService.fetchRepo(repo);
              this.statusBanner = { kind: 'info', text: 'Fetched remote updates.' };
            });
          }
          break;
        }

        case 'pull': {
          if (repo) {
            await this.withBusy('pull', async () => {
              await this.gitService.pullRepo(repo);
              this.statusBanner = { kind: 'success', text: 'Pulled latest changes.' };
            });
          }
          break;
        }

        case 'push': {
          if (repo && this.snapshot) {
            const snap = this.snapshot;
            await this.withBusy('push', async () => {
              await this.gitService.pushRepo(repo, snap.branch, Boolean(snap.upstream));
              this.statusBanner = { kind: 'success', text: `Pushed "${snap.branch}" to remote.` };
            });
          }
          break;
        }

        case 'stageFiles': {
          if (repo && msg.files?.length) {
            await this.gitService.stageFiles(repo, msg.files);
            await this.refreshState();
          }
          break;
        }

        case 'unstageFiles': {
          if (repo && msg.files?.length) {
            await this.gitService.unstageFiles(repo, msg.files);
            await this.refreshState();
          }
          break;
        }

        case 'stageAll': {
          if (repo) {
            await this.gitService.stageAll(repo);
            await this.refreshState();
          }
          break;
        }

        case 'unstageAll': {
          if (repo) {
            await this.gitService.unstageAll(repo);
            await this.refreshState();
          }
          break;
        }

        case 'stageOnlyGroup': {
          if (repo && msg.files?.length) {
            await this.gitService.unstageAll(repo);
            await this.gitService.stageFiles(repo, msg.files);
            this.statusBanner = {
              kind: 'info',
              text: `Staged ${msg.files.length} file(s) for atomic commit.`,
            };
            await this.refreshState();
          }
          break;
        }

        case 'addGitignore': {
          if (repo && msg.pattern) {
            if (msg.unstageFile) {
              await this.gitService.unstageFiles(repo, [msg.unstageFile]).catch(() => undefined);
            }
            const { added } = this.gitService.addToGitignore(repo, msg.pattern);
            this.statusBanner = {
              kind: 'success',
              text: added
                ? `Added "${msg.pattern}" to .gitignore.`
                : `"${msg.pattern}" is already in .gitignore.`,
            };
            await this.refreshState();
          }
          break;
        }

        case 'untrackCached': {
          if (repo && msg.filePath) {
            await this.gitService.untrackCachedFiles(repo, [msg.filePath]);
            this.statusBanner = {
              kind: 'success',
              text: `Removed "${msg.filePath}" from Git index (kept on disk).`,
            };
            await this.refreshState();
          }
          break;
        }

        case 'openDiff': {
          if (repo && msg.filePath) {
            const fullUri = vscode.Uri.file(path.join(repo, msg.filePath));
            await vscode.commands.executeCommand('vscode.open', fullUri);
          }
          break;
        }

        case 'suggestCommit': {
          await this.runSuggestCommit();
          break;
        }

        case 'commit':
        case 'commitAndPush': {
          if (!repo || !this.snapshot || !msg.subject?.trim()) {
            return;
          }
          const snap = this.snapshot;
          const shouldPush = msg.type === 'commitAndPush';
          await this.withBusy('commit', async () => {
            const runHooks = vscode.workspace.isTrusted ? Boolean(msg.runHooks) : false;
            await this.gitService.commitChanges(repo, msg.subject!, msg.body || '', {
              amend: Boolean(msg.amend),
              runHooks,
            });
            this.lastSuggestion = null;
            if (shouldPush) {
              const updatedSnap = await this.gitService.getRepoSnapshot(repo);
              await this.gitService.pushRepo(
                repo,
                updatedSnap.branch,
                Boolean(updatedSnap.upstream)
              );
              this.statusBanner = {
                kind: 'success',
                text: `Committed & pushed to "${updatedSnap.branch}".`,
              };
            } else {
              this.statusBanner = {
                kind: 'success',
                text: `Committed on "${snap.branch}".`,
              };
            }
          });
          break;
        }

        case 'updateSetting': {
          if (msg.key && msg.value !== undefined) {
            await vscode.workspace
              .getConfiguration('gitPulse')
              .update(msg.key, msg.value, vscode.ConfigurationTarget.Global);
            this.pushState();
          }
          break;
        }
      }
    } catch (err) {
      this.statusBanner = {
        kind: 'error',
        text: err instanceof Error ? err.message : String(err),
      };
      this.pushState();
    }
  }

  private async runSuggestCommit(): Promise<void> {
    if (!this.selectedRepoRoot || !this.snapshot) {
      return;
    }
    const repo = this.selectedRepoRoot;

    await this.withBusy('suggest', async () => {
      // If nothing is staged yet, keep working tree diff ready without forcing git add unless user wants
      const snap = await this.gitService.getRepoSnapshot(repo);
      this.snapshot = snap;
      if (snap.stagedFiles.length === 0 && snap.unstagedFiles.length === 0) {
        this.statusBanner = { kind: 'info', text: 'Working tree is clean—nothing to suggest.' };
        return;
      }

      const diffPayload = await this.gitService.getFilteredDiffForAi(repo, snap);
      const cfg = vscode.workspace.getConfiguration('gitPulse');
      const provider: AiProviderId = vscode.workspace.isTrusted
        ? cfg.get<AiProviderId>('aiProvider', 'auto')
        : 'offline';
      const style = cfg.get<CommitStyle>('commitStyle', 'conventional');
      const redact = cfg.get<boolean>('privacyRedactSecrets', true);

      const res = await this.aiEngine.suggestCommitMessage(
        snap,
        diffPayload,
        provider,
        style,
        redact
      );

      this.suggestionSeq++;
      this.lastSuggestion = {
        ...res,
        nonceId: this.suggestionSeq,
      };

      if (res.fallbackReason) {
        this.statusBanner = { kind: 'warn', text: res.fallbackReason };
      } else {
        const srcNote =
          snap.stagedFiles.length === 0 ? ' (previewed from unstaged changes — stage files to commit)' : '';
        this.statusBanner = {
          kind: 'info',
          text: `Suggested via ${res.providerUsed}${srcNote}.`,
        };
      }
    });
  }

  private async withBusy(actionName: string, fn: () => Promise<void>): Promise<void> {
    this.busyAction = actionName;
    this.pushState();
    try {
      await fn();
    } finally {
      this.busyAction = null;
      await this.refreshState();
    }
  }

  private updateStatusBar(): void {
    if (!this.snapshot) {
      this.statusBarItem.text = '$(git-branch) Git Pulse';
      this.statusBarItem.backgroundColor = undefined;
      this.statusBarItem.tooltip = 'Git Pulse AI — Open a Git repository';
      return;
    }

    const s = this.snapshot;
    const syncPart =
      s.ahead || s.behind
        ? ` • ${s.ahead ? `↑${s.ahead}` : ''}${s.behind ? `↓${s.behind}` : ''}`
        : '';
    const stagePart =
      s.stagedFiles.length > 0
        ? `${s.stagedFiles.length} staged`
        : s.unstagedFiles.length > 0
          ? `${s.unstagedFiles.length} changed`
          : 'clean';

    this.statusBarItem.text = `$(git-branch) ${s.branch} • ${stagePart}${syncPart}`;

    if (this.security && this.security.blockerCount > 0) {
      this.statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
    } else if (this.security && this.security.warningCount > 0) {
      this.statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    } else {
      this.statusBarItem.backgroundColor = undefined;
    }

    const md = new vscode.MarkdownString('', true);
    md.isTrusted = true;
    md.supportThemeIcons = true;

    md.appendMarkdown(`### $(git-branch) Git Pulse AI — \`${s.branch}\`\n\n`);
    md.appendMarkdown(
      `- **Repository:** \`${s.repoName}\`${s.upstream ? ` (\`${s.upstream}\` • ↑${s.ahead} ↓${s.behind})` : ' _(no upstream)_'}\n`
    );
    md.appendMarkdown(
      `- **Working Tree:** **${s.stagedFiles.length}** staged, **${s.unstagedFiles.length}** unstaged/untracked\n`
    );
    if (this.security) {
      const shieldText =
        this.security.blockerCount > 0
          ? `$(error) **${this.security.blockerCount} secret/conflict blocker(s)**`
          : this.security.warningCount > 0
            ? `$(warning) **${this.security.warningCount} .gitignore advisory**`
            : `$(pass) Clean (secrets redacted locally before CLI)`;
      md.appendMarkdown(`- **Pre-Commit Shield:** ${shieldText}\n`);
    }
    md.appendMarkdown(
      `\n---\n[$(sparkle) Suggest Commit](command:${CMD_GENERATE}) &nbsp;&nbsp;•&nbsp;&nbsp; [$(refresh) Refresh](command:${CMD_REFRESH}) &nbsp;&nbsp;•&nbsp;&nbsp; [$(git-commit) Open Manager](command:${CMD_OPEN})\n`
    );

    this.statusBarItem.tooltip = md;
  }

  private pushState(): void {
    if (!this.webviewView || !this.webviewView.visible) {
      return;
    }
    const cfg = vscode.workspace.getConfiguration('gitPulse');
    const clis: Record<ConcreteProviderId, ReturnType<typeof detectInstalledAiClis>[ConcreteProviderId]> =
      detectInstalledAiClis();

    const wsFolders = (vscode.workspace.workspaceFolders || []).map((f) => ({
      root: f.uri.fsPath,
      name: path.basename(f.uri.fsPath),
    }));
    const uninitializedFolders = wsFolders.filter(
      (wf) => !this.repos.some((r) => wf.root === r || wf.root.startsWith(r + path.sep))
    );

    const payload: GitPulseWebviewPayload = {
      repos: this.repos.map((r) => ({ root: r, name: path.basename(r) })),
      uninitializedFolders,
      selectedRepoRoot: this.selectedRepoRoot,
      snapshot: this.snapshot,
      security: this.security,
      atomicGroups: this.snapshot ? suggestAtomicCommitGroups(this.snapshot) : [],
      clis,
      aiProvider: cfg.get<AiProviderId>('aiProvider', 'auto'),
      commitStyle: cfg.get<CommitStyle>('commitStyle', 'conventional'),
      privacyRedactSecrets: cfg.get<boolean>('privacyRedactSecrets', true),
      runPreCommitCheck: cfg.get<boolean>('runPreCommitCheck', true),
      busyAction: this.busyAction,
      lastSuggestion: this.lastSuggestion,
      statusBanner: this.statusBanner,
      workspaceTrusted: vscode.workspace.isTrusted,
    };

    void this.webviewView.webview.postMessage({ type: 'state', payload });
  }

  private registerWatchers(): void {
    const gitPatterns = ['**/.git/HEAD', '**/.git/index', '**/.gitignore'];
    for (const pat of gitPatterns) {
      const w = vscode.workspace.createFileSystemWatcher(pat);
      const trigger = () => this.scheduleRefresh();
      w.onDidCreate(trigger, null, this.disposables);
      w.onDidChange(trigger, null, this.disposables);
      w.onDidDelete(trigger, null, this.disposables);
      this.disposables.push(w);
    }

    this.disposables.push(
      vscode.workspace.onDidSaveTextDocument(() => this.scheduleRefresh()),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.scheduleRefresh()),
      vscode.window.onDidChangeActiveTextEditor(() => this.scheduleRefresh()),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('gitPulse')) {
          this.pushState();
        }
      })
    );
  }

  private scheduleRefresh(): void {
    if (this.busyAction) return;
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => {
      void this.refreshState();
    }, 300);
  }

  public dispose(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.statusBarItem.dispose();
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}

let controller: GitPulseController | undefined;

export function activate(context: vscode.ExtensionContext): void {
  controller = new GitPulseController();

  context.subscriptions.push(
    controller,
    vscode.window.registerWebviewViewProvider(VIEW_ID, controller, {
      webviewOptions: { retainContextWhenHidden: false },
    }),
    vscode.commands.registerCommand(CMD_REFRESH, async () => {
      await controller?.refreshState();
    }),
    vscode.commands.registerCommand(CMD_GENERATE, async () => {
      await controller?.generateCommitFromCommand();
    }),
    vscode.commands.registerCommand(CMD_OPEN, async () => {
      await controller?.openDashboard();
    })
  );

  void controller.initialize();
}

export function deactivate(): void {
  controller?.dispose();
  controller = undefined;
}
