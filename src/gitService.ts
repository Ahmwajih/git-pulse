import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

export type FileChangeCode = 'M' | 'A' | 'D' | 'R' | 'C' | 'U' | '?';

export interface GitFileEntry {
  path: string;
  origPath?: string;
  status: FileChangeCode;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  conflicted: boolean;
  additions: number;
  deletions: number;
  suggestedIgnorePattern: string;
}

export interface RecentCommitItem {
  hash: string;
  subject: string;
  relativeTime: string;
}

export interface GitRepoSnapshot {
  repoRoot: string;
  repoName: string;
  branch: string;
  detached: boolean;
  oid: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  stagedFiles: GitFileEntry[];
  unstagedFiles: GitFileEntry[];
  branches: string[];
  recentCommits: RecentCommitItem[];
  trackedButIgnored: string[];
  hasGitignore: boolean;
  hasPreCommitHook: boolean;
  lastSubject?: string;
}

export interface FilteredDiffPayload {
  source: 'staged' | 'working';
  changedFiles: string[];
  skippedNoiseFiles: string[];
  rawDiff: string;
  truncated: boolean;
}

const NOISE_DIFF_PATTERNS = [
  /(^|\/)package-lock\.json$/i,
  /(^|\/)pnpm-lock\.yaml$/i,
  /(^|\/)yarn\.lock$/i,
  /(^|\/)bun\.lockb?$/i,
  /(^|\/)Cargo\.lock$/i,
  /(^|\/)Gemfile\.lock$/i,
  /(^|\/)poetry\.lock$/i,
  /(^|\/)composer\.lock$/i,
  /\.min\.(js|css)$/i,
  /\.map$/i,
  /\.vsix$/i,
  /\.(png|jpg|jpeg|gif|webp|ico|pdf|woff2?|ttf|eot|zip|tar|gz|jar|jks|keystore)$/i,
];

const MAX_AI_DIFF_CHARS = 18000;

export function isNoisyDiffFile(filePath: string): boolean {
  return NOISE_DIFF_PATTERNS.some((re) => re.test(filePath));
}

export function computeSuggestedIgnorePattern(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const base = path.posix.basename(normalized);
  const ext = path.posix.extname(base).toLowerCase();

  if (base.startsWith('.env') && base !== '.env.example') {
    return base;
  }
  if (['.vsix', '.jks', '.keystore', '.pem', '.key', '.p12', '.log'].includes(ext)) {
    return `*${ext}`;
  }
  const firstSeg = normalized.split('/')[0];
  if (['node_modules', 'dist', 'out', 'build', '.gradle', '.kotlin', 'coverage'].includes(firstSeg)) {
    return `${firstSeg}/`;
  }
  return normalized;
}

function resolveGitBinary(): string {
  const candidates = ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git', '/bin/git'];
  if (process.platform !== 'win32') {
    for (const c of candidates) {
      try {
        if (fs.existsSync(c)) return c;
      } catch {
        // ignore
      }
    }
  }
  return 'git';
}

const GIT_BIN = resolveGitBinary();

function runGit(
  repoRoot: string,
  args: string[],
  timeoutMs: number = 15000
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      GIT_BIN,
      ['-c', 'safe.directory=*', ...args],
      {
        cwd: repoRoot,
        maxBuffer: 8 * 1024 * 1024,
        timeout: timeoutMs,
        windowsHide: true,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
          LC_ALL: 'C',
        },
      },
      (error, stdout, stderr) => {
        if (error) {
          const detail = (stderr || stdout || error.message || '').trim();
          reject(new Error(detail || `git ${args[0]} failed`));
          return;
        }
        resolve({ stdout, stderr });
      }
    );
  });
}

export async function discoverGitReposAsync(candidateDirs: string[]): Promise<string[]> {
  const found: string[] = [];
  const seen = new Set<string>();
  const skipDirs = new Set([
    'node_modules',
    '.git',
    'dist',
    'out',
    'build',
    '.gradle',
    '.kotlin',
    '.venv',
    'venv',
    'target',
  ]);

  const addIfNew = (dir: string) => {
    try {
      const normalized = path.resolve(dir);
      const real = fs.realpathSync(normalized);
      if (!seen.has(real)) {
        seen.add(real);
        found.push(normalized);
      }
    } catch {
      // ignore
    }
  };

  // 1. Resolve ancestor / exact Git top-level for every open workspace folder or active editor dir
  for (const rawDir of candidateDirs) {
    if (!rawDir) continue;
    try {
      if (!fs.existsSync(rawDir)) continue;
      const stat = fs.statSync(rawDir);
      const dir = stat.isDirectory() ? rawDir : path.dirname(rawDir);
      const { stdout } = await runGit(dir, ['rev-parse', '--show-toplevel'], 4000);
      const topLevel = stdout.trim();
      if (topLevel && fs.existsSync(topLevel)) {
        addIfNew(topLevel);
      }
    } catch {
      // Not inside an existing git worktree; scan child directories below
    }
  }

  // 2. Scan child directories up to depth 3 (for multi-repo parent workspaces)
  const walkChildren = (dir: string, depth: number) => {
    if (depth > 3) return;
    try {
      const gitMarker = path.join(dir, '.git');
      if (fs.existsSync(gitMarker)) {
        addIfNew(dir);
      }
      if (depth === 3) return;
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory() || skipDirs.has(entry.name) || entry.name.startsWith('.')) {
          continue;
        }
        walkChildren(path.join(dir, entry.name), depth + 1);
      }
    } catch {
      // ignore
    }
  };

  for (const rawDir of candidateDirs) {
    if (!rawDir) continue;
    try {
      if (fs.existsSync(rawDir) && fs.statSync(rawDir).isDirectory()) {
        walkChildren(rawDir, 0);
      }
    } catch {
      // ignore
    }
  }

  return found;
}

export function discoverGitRepos(workspaceRoots: string[]): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const skipDirs = new Set(['node_modules', '.git', 'dist', 'out', 'build', '.gradle', '.venv', 'venv']);

  const addIfRepo = (dir: string): boolean => {
    try {
      if (fs.existsSync(path.join(dir, '.git'))) {
        const real = fs.realpathSync(dir);
        if (!seen.has(real)) {
          seen.add(real);
          found.push(path.resolve(dir));
        }
        return true;
      }
    } catch {
      // ignore
    }
    return false;
  };

  // Walk upward first so subfolders inside a repo find their parent .git
  for (const root of workspaceRoots) {
    let curr = path.resolve(root);
    while (true) {
      if (addIfRepo(curr)) break;
      const parent = path.dirname(curr);
      if (parent === curr) break;
      curr = parent;
    }
  }

  // Walk downward up to depth 3
  const walkDown = (dir: string, depth: number) => {
    if (depth > 3) return;
    addIfRepo(dir);
    if (depth === 3) return;
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory() || skipDirs.has(entry.name) || entry.name.startsWith('.')) continue;
        walkDown(path.join(dir, entry.name), depth + 1);
      }
    } catch {
      // ignore
    }
  };

  for (const root of workspaceRoots) {
    walkDown(root, 0);
  }

  return found;
}

export function parsePorcelainV2Status(raw: string): {
  branch: string;
  detached: boolean;
  oid: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  stagedFiles: GitFileEntry[];
  unstagedFiles: GitFileEntry[];
} {
  let branch = 'HEAD';
  let detached = false;
  let oid = '';
  let upstream: string | null = null;
  let ahead = 0;
  let behind = 0;

  const stagedFiles: GitFileEntry[] = [];
  const unstagedFiles: GitFileEntry[] = [];

  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    if (!line) continue;

    if (line.startsWith('# ')) {
      if (line.startsWith('# branch.oid ')) {
        oid = line.slice('# branch.oid '.length).trim();
      } else if (line.startsWith('# branch.head ')) {
        const headVal = line.slice('# branch.head '.length).trim();
        if (headVal === '(detached)') {
          detached = true;
          branch = oid ? `HEAD (${oid.slice(0, 7)})` : 'HEAD (detached)';
        } else {
          branch = headVal;
        }
      } else if (line.startsWith('# branch.upstream ')) {
        upstream = line.slice('# branch.upstream '.length).trim() || null;
      } else if (line.startsWith('# branch.ab ')) {
        const abMatch = /\+(\d+)\s+-(\d+)/.exec(line);
        if (abMatch) {
          ahead = Number(abMatch[1]);
          behind = Number(abMatch[2]);
        }
      }
      continue;
    }

    // Untracked: ? <path>
    if (line.startsWith('? ')) {
      const filePath = unquoteGitPath(line.slice(2));
      unstagedFiles.push({
        path: filePath,
        status: '?',
        staged: false,
        unstaged: true,
        untracked: true,
        conflicted: false,
        additions: 0,
        deletions: 0,
        suggestedIgnorePattern: computeSuggestedIgnorePattern(filePath),
      });
      continue;
    }

    // Unmerged conflict: u <XY> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>
    if (line.startsWith('u ')) {
      const parts = line.split(' ');
      const filePath = unquoteGitPath(parts.slice(10).join(' '));
      unstagedFiles.push({
        path: filePath,
        status: 'U',
        staged: false,
        unstaged: true,
        untracked: false,
        conflicted: true,
        additions: 0,
        deletions: 0,
        suggestedIgnorePattern: computeSuggestedIgnorePattern(filePath),
      });
      continue;
    }

    // Ordinary changed entry: 1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>
    if (line.startsWith('1 ')) {
      const xy = line.slice(2, 4);
      const x = xy[0];
      const y = xy[1];
      const parts = line.split(' ');
      const filePath = unquoteGitPath(parts.slice(8).join(' '));

      if (x !== '.') {
        stagedFiles.push({
          path: filePath,
          status: mapStatusChar(x),
          staged: true,
          unstaged: y !== '.',
          untracked: false,
          conflicted: false,
          additions: 0,
          deletions: 0,
          suggestedIgnorePattern: computeSuggestedIgnorePattern(filePath),
        });
      }
      if (y !== '.') {
        unstagedFiles.push({
          path: filePath,
          status: mapStatusChar(y),
          staged: x !== '.',
          unstaged: true,
          untracked: false,
          conflicted: false,
          additions: 0,
          deletions: 0,
          suggestedIgnorePattern: computeSuggestedIgnorePattern(filePath),
        });
      }
      continue;
    }

    // Renamed or copied entry: 2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <X><score> <path>\t<origPath>
    if (line.startsWith('2 ')) {
      const xy = line.slice(2, 4);
      const x = xy[0];
      const y = xy[1];
      const tabIdx = line.indexOf('\t');
      const beforeTab = tabIdx !== -1 ? line.slice(0, tabIdx) : line;
      const origRaw = tabIdx !== -1 ? line.slice(tabIdx + 1) : undefined;
      const parts = beforeTab.split(' ');
      const filePath = unquoteGitPath(parts.slice(9).join(' '));
      const origPath = origRaw ? unquoteGitPath(origRaw) : undefined;

      if (x !== '.') {
        stagedFiles.push({
          path: filePath,
          origPath,
          status: mapStatusChar(x),
          staged: true,
          unstaged: y !== '.',
          untracked: false,
          conflicted: false,
          additions: 0,
          deletions: 0,
          suggestedIgnorePattern: computeSuggestedIgnorePattern(filePath),
        });
      }
      if (y !== '.') {
        unstagedFiles.push({
          path: filePath,
          origPath,
          status: mapStatusChar(y),
          staged: x !== '.',
          unstaged: true,
          untracked: false,
          conflicted: false,
          additions: 0,
          deletions: 0,
          suggestedIgnorePattern: computeSuggestedIgnorePattern(filePath),
        });
      }
    }
  }

  return {
    branch,
    detached,
    oid,
    upstream,
    ahead,
    behind,
    stagedFiles,
    unstagedFiles,
  };
}

function mapStatusChar(ch: string): FileChangeCode {
  switch (ch) {
    case 'A': return 'A';
    case 'D': return 'D';
    case 'R': return 'R';
    case 'C': return 'C';
    case 'U': return 'U';
    default: return 'M';
  }
}

function unquoteGitPath(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed
      .slice(1, -1)
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\')
      .replace(/\\t/g, '\t')
      .replace(/\\n/g, '\n');
  }
  return trimmed;
}

function parseNumstatMap(raw: string): Map<string, { add: number; del: number }> {
  const map = new Map<string, { add: number; del: number }>();
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const add = parts[0] === '-' ? 0 : Number(parts[0]) || 0;
    const del = parts[1] === '-' ? 0 : Number(parts[1]) || 0;
    let filePath = unquoteGitPath(parts.slice(2).join('\t'));
    // Handle rename arrow a/{old => new}/b
    if (filePath.includes(' => ')) {
      filePath = filePath.replace(/\{[^}]* => ([^}]*)\}/g, '$1');
      if (filePath.includes(' => ')) {
        filePath = filePath.split(' => ').pop()!.trim();
      }
    }
    map.set(filePath, { add, del });
  }
  return map;
}

export class GitService {
  public async getRepoSnapshot(repoRoot: string): Promise<GitRepoSnapshot> {
    const [
      statusRes,
      stagedStatRes,
      unstagedStatRes,
      branchesRes,
      logRes,
      ignoredTrackedRes,
    ] = await Promise.all([
      runGit(repoRoot, ['status', '--porcelain=v2', '--branch', '-uall']),
      runGit(repoRoot, ['diff', '--cached', '--numstat']).catch(() => ({ stdout: '', stderr: '' })),
      runGit(repoRoot, ['diff', '--numstat']).catch(() => ({ stdout: '', stderr: '' })),
      runGit(repoRoot, ['branch', '--format=%(refname:short)']).catch(() => ({ stdout: '', stderr: '' })),
      runGit(repoRoot, ['log', '-n', '5', '--pretty=format:%h\t%s\t%cr']).catch(() => ({ stdout: '', stderr: '' })),
      runGit(repoRoot, ['ls-files', '-ci', '--exclude-standard']).catch(() => ({ stdout: '', stderr: '' })),
    ]);

    const parsed = parsePorcelainV2Status(statusRes.stdout);
    const stagedNums = parseNumstatMap(stagedStatRes.stdout);
    const unstagedNums = parseNumstatMap(unstagedStatRes.stdout);

    for (const item of parsed.stagedFiles) {
      const stat = stagedNums.get(item.path);
      if (stat) {
        item.additions = stat.add;
        item.deletions = stat.del;
      }
    }
    for (const item of parsed.unstagedFiles) {
      const stat = unstagedNums.get(item.path);
      if (stat) {
        item.additions = stat.add;
        item.deletions = stat.del;
      }
    }

    const branches = branchesRes.stdout
      .split(/\r?\n/)
      .map((b) => b.trim())
      .filter(Boolean);

    const recentCommits: RecentCommitItem[] = logRes.stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const [hash = '', subject = '', relativeTime = ''] = line.split('\t');
        return { hash, subject, relativeTime };
      });

    const trackedButIgnored = ignoredTrackedRes.stdout
      .split(/\r?\n/)
      .map((f) => f.trim())
      .filter(Boolean);

    const hasGitignore = fs.existsSync(path.join(repoRoot, '.gitignore'));
    const hasPreCommitHook = fs.existsSync(path.join(repoRoot, '.git', 'hooks', 'pre-commit'));

    return {
      repoRoot,
      repoName: path.basename(repoRoot),
      branch: parsed.branch,
      detached: parsed.detached,
      oid: parsed.oid,
      upstream: parsed.upstream,
      ahead: parsed.ahead,
      behind: parsed.behind,
      stagedFiles: parsed.stagedFiles,
      unstagedFiles: parsed.unstagedFiles,
      branches,
      recentCommits,
      trackedButIgnored,
      hasGitignore,
      hasPreCommitHook,
      lastSubject: recentCommits[0]?.subject,
    };
  }

  public async stageFiles(repoRoot: string, paths: string[]): Promise<void> {
    if (paths.length === 0) return;
    await runGit(repoRoot, ['add', '--', ...paths]);
  }

  public async stageAll(repoRoot: string): Promise<void> {
    await runGit(repoRoot, ['add', '-A']);
  }

  public async unstageFiles(repoRoot: string, paths: string[]): Promise<void> {
    if (paths.length === 0) return;
    try {
      await runGit(repoRoot, ['reset', 'HEAD', '--', ...paths]);
    } catch {
      // Unborn HEAD repository fallback
      await runGit(repoRoot, ['rm', '--cached', '-r', '--', ...paths]);
    }
  }

  public async unstageAll(repoRoot: string): Promise<void> {
    try {
      await runGit(repoRoot, ['reset', 'HEAD']);
    } catch {
      await runGit(repoRoot, ['rm', '--cached', '-r', '.']);
    }
  }

  public async discardFile(repoRoot: string, filePath: string, isUntracked: boolean): Promise<void> {
    if (isUntracked) {
      const full = path.resolve(repoRoot, filePath);
      if (full.startsWith(path.resolve(repoRoot) + path.sep)) {
        fs.rmSync(full, { recursive: true, force: true });
      }
      return;
    }
    await runGit(repoRoot, ['checkout', '--', filePath]);
  }

  public addToGitignore(repoRoot: string, pattern: string): { added: boolean; gitignorePath: string } {
    const cleanPattern = pattern.trim();
    const gitignorePath = path.join(repoRoot, '.gitignore');
    if (!cleanPattern) {
      return { added: false, gitignorePath };
    }

    let existing = '';
    if (fs.existsSync(gitignorePath)) {
      existing = fs.readFileSync(gitignorePath, 'utf8');
      const lines = existing.split(/\r?\n/).map((l) => l.trim());
      if (lines.includes(cleanPattern)) {
        return { added: false, gitignorePath };
      }
    }

    const prefix = existing && !existing.endsWith('\n') ? '\n' : '';
    fs.writeFileSync(gitignorePath, `${existing}${prefix}${cleanPattern}\n`, 'utf8');
    return { added: true, gitignorePath };
  }

  public async untrackCachedFiles(repoRoot: string, paths: string[]): Promise<void> {
    if (paths.length === 0) return;
    await runGit(repoRoot, ['rm', '--cached', '-r', '--', ...paths]);
  }

  public async switchBranch(repoRoot: string, branchName: string): Promise<void> {
    await runGit(repoRoot, ['checkout', branchName.trim()]);
  }

  public async createBranch(repoRoot: string, branchName: string): Promise<void> {
    await runGit(repoRoot, ['checkout', '-b', branchName.trim()]);
  }

  public async fetchRepo(repoRoot: string): Promise<void> {
    await runGit(repoRoot, ['fetch', '--prune'], 30000);
  }

  public async pullRepo(repoRoot: string): Promise<string> {
    const { stdout } = await runGit(repoRoot, ['pull', '--autostash'], 45000);
    return stdout.trim();
  }

  public async commitChanges(
    repoRoot: string,
    subject: string,
    body: string = '',
    options: { amend?: boolean; runHooks?: boolean } = {}
  ): Promise<string> {
    const cleanSubject = subject.trim();
    if (!cleanSubject) {
      throw new Error('Commit subject cannot be empty.');
    }

    const args = ['commit'];
    if (options.amend) {
      args.push('--amend');
    }
    if (options.runHooks === false) {
      args.push('--no-verify');
    }
    args.push('-m', cleanSubject);
    if (body.trim()) {
      args.push('-m', body.trim());
    }

    const { stdout } = await runGit(repoRoot, args, 60000);
    return stdout.trim();
  }

  public async pushRepo(repoRoot: string, branch: string, hasUpstream: boolean): Promise<string> {
    const args = hasUpstream ? ['push'] : ['push', '-u', 'origin', branch];
    const { stdout, stderr } = await runGit(repoRoot, args, 60000);
    return (stdout || stderr || 'Pushed successfully.').trim();
  }

  public async initRepo(folderPath: string, defaultBranch: string = 'main'): Promise<void> {
    try {
      await runGit(folderPath, ['init', '-b', defaultBranch]);
    } catch {
      await runGit(folderPath, ['init']);
      await runGit(folderPath, ['checkout', '-b', defaultBranch]).catch(() => undefined);
    }
  }

  public async getRawStagedDiff(repoRoot: string): Promise<string> {
    const { stdout } = await runGit(repoRoot, ['diff', '--cached', '--unified=2']).catch(() => ({
      stdout: '',
      stderr: '',
    }));
    return stdout;
  }

  public async getFilteredDiffForAi(
    repoRoot: string,
    snapshot: GitRepoSnapshot
  ): Promise<FilteredDiffPayload> {
    const useStaged = snapshot.stagedFiles.length > 0;
    const entries = useStaged ? snapshot.stagedFiles : snapshot.unstagedFiles;
    const changedFiles = entries.map((e) => e.path);
    const skippedNoiseFiles = changedFiles.filter((f) => isNoisyDiffFile(f));
    const includedFiles = changedFiles.filter((f) => !isNoisyDiffFile(f));

    let rawDiff = '';
    if (includedFiles.length > 0) {
      const baseArgs = useStaged
        ? ['diff', '--cached', '--unified=2', '--', ...includedFiles]
        : ['diff', '--unified=2', '--', ...includedFiles];
      const { stdout } = await runGit(repoRoot, baseArgs).catch(() => ({ stdout: '' }));
      rawDiff = stdout;

      // Include small preview of untracked text files if using working tree
      if (!useStaged) {
        for (const entry of entries) {
          if (entry.untracked && !isNoisyDiffFile(entry.path) && rawDiff.length < MAX_AI_DIFF_CHARS) {
            try {
              const full = path.join(repoRoot, entry.path);
              const stat = fs.statSync(full);
              if (stat.isFile() && stat.size <= 32 * 1024) {
                const text = fs.readFileSync(full, 'utf8').slice(0, 1500);
                if (!text.includes('\u0000')) {
                  rawDiff += `\n--- /dev/null\n+++ b/${entry.path}\n${text
                    .split(/\r?\n/)
                    .map((l) => '+' + l)
                    .join('\n')}\n`;
                }
              }
            } catch {
              // ignore unreadable untracked file
            }
          }
        }
      }
    }

    const truncated = rawDiff.length > MAX_AI_DIFF_CHARS;
    if (truncated) {
      rawDiff = rawDiff.slice(0, MAX_AI_DIFF_CHARS) + '\n... [diff truncated for token budget]';
    }

    return {
      source: useStaged ? 'staged' : 'working',
      changedFiles,
      skippedNoiseFiles,
      rawDiff,
      truncated,
    };
  }
}
