import { spawn, ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { FilteredDiffPayload, GitFileEntry, GitRepoSnapshot } from './gitService';
import { redactDiffForAi } from './privacyGuard';

export type AiProviderId = 'auto' | 'codex' | 'claude' | 'gemini' | 'offline';
export type ConcreteProviderId = 'codex' | 'claude' | 'gemini' | 'offline';
export type CommitStyle = 'conventional' | 'concise' | 'detailed';

export interface LocalCliStatus {
  id: ConcreteProviderId;
  label: string;
  installed: boolean;
  binaryPath: string | null;
}

export interface CommitSuggestionResult {
  subject: string;
  body: string;
  providerUsed: ConcreteProviderId;
  redactionCount: number;
  promptTokens: number;
  redactedPromptPreview: string;
  fallbackReason?: string;
}

export interface AtomicCommitGroup {
  id: string;
  label: string;
  suggestedSubject: string;
  files: string[];
}

const CLI_BINARIES: Array<{ id: 'codex' | 'claude' | 'gemini'; label: string }> = [
  { id: 'codex', label: 'OpenAI Codex CLI' },
  { id: 'claude', label: 'Claude Code CLI' },
  { id: 'gemini', label: 'Gemini CLI' },
];

export function resolveCliExecutable(binary: string): string | null {
  const home = os.homedir();
  const envDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);

  const nvmDirs: string[] = [];
  const nvmBase = path.join(home, '.nvm', 'versions', 'node');
  try {
    if (fs.existsSync(nvmBase)) {
      const versions = fs.readdirSync(nvmBase).sort().reverse();
      for (const v of versions.slice(0, 5)) {
        nvmDirs.push(path.join(nvmBase, v, 'bin'));
      }
    }
  } catch {
    // ignore
  }

  const extraDirs = [
    path.join(home, '.local', 'bin'),
    path.join(home, '.npm-global', 'bin'),
    path.join(home, '.yarn', 'bin'),
    path.join(home, '.pnpm'),
    path.join(home, '.cargo', 'bin'),
    ...nvmDirs,
    '/usr/local/bin',
    '/opt/homebrew/bin',
    '/usr/bin',
    '/bin',
  ];

  const isWin = process.platform === 'win32';
  const exts = isWin ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];

  for (const dir of [...envDirs, ...extraDirs]) {
    for (const ext of exts) {
      const full = path.join(dir, isWin ? `${binary}${ext}` : binary);
      try {
        const stat = fs.statSync(full);
        if (stat.isFile()) {
          fs.accessSync(full, isWin ? fs.constants.F_OK : fs.constants.X_OK);
          return full;
        }
      } catch {
        // continue
      }
    }
  }
  return null;
}

export function detectInstalledAiClis(): Record<ConcreteProviderId, LocalCliStatus> {
  const out = {} as Record<ConcreteProviderId, LocalCliStatus>;
  for (const item of CLI_BINARIES) {
    const resolved = resolveCliExecutable(item.id);
    out[item.id] = {
      id: item.id,
      label: item.label,
      installed: Boolean(resolved),
      binaryPath: resolved,
    };
  }
  out.offline = {
    id: 'offline',
    label: 'Offline Heuristic (Zero CLI)',
    installed: true,
    binaryPath: 'built-in',
  };
  return out;
}

export function buildRedactedCommitPrompt(
  snapshot: GitRepoSnapshot,
  diffPayload: FilteredDiffPayload,
  style: CommitStyle,
  redactSecrets: boolean
): {
  prompt: string;
  redactionCount: number;
  promptTokens: number;
} {
  const styleInstruction =
    style === 'conventional'
      ? 'Format strictly as a Conventional Commit: <type>(<optional-scope>): <imperative subject under 72 chars>. Add 2-4 concise "- " bullet points in the body ONLY if multiple files or non-trivial changes exist.'
      : style === 'concise'
        ? 'Format as a single crisp imperative subject line under 65 characters with NO body.'
        : 'Format with a clear imperative subject line (<type>(<scope>): <summary> under 72 chars), followed by a blank line and 3-5 concise "- " bullet points explaining key changes.';

  const recentExamples = snapshot.recentCommits
    .slice(0, 3)
    .map((c) => `  ${c.subject}`)
    .join('\n');

  const redacted = redactDiffForAi(diffPayload.rawDiff, redactSecrets);

  const sections: string[] = [
    'You are generating a Git commit message. Output ONLY the raw commit message text (no markdown code fences, no commentary, no quotes).',
    styleInstruction,
    `Branch: ${snapshot.branch}`,
    `Changed files (${diffPayload.source}, ${diffPayload.changedFiles.length} total):`,
    ...diffPayload.changedFiles.slice(0, 30).map((f) => `  - ${f}`),
  ];

  if (diffPayload.skippedNoiseFiles.length > 0) {
    sections.push(
      `Skipped lockfiles/binaries from diff (${diffPayload.skippedNoiseFiles.length}): ${diffPayload.skippedNoiseFiles.slice(0, 8).join(', ')}`
    );
  }
  if (recentExamples) {
    sections.push(`Recent repo commit style:\n${recentExamples}`);
  }
  sections.push('--- BEGIN REDACTED GIT DIFF ---');
  sections.push(redacted.redactedText || '(file renames/mode or binary changes only)');
  sections.push('--- END REDACTED GIT DIFF ---');

  const prompt = sections.join('\n');
  return {
    prompt,
    redactionCount: redacted.redactionCount,
    promptTokens: Math.ceil(prompt.length / 3.7),
  };
}

export function parseRawCommitOutput(rawOutput: string): { subject: string; body: string } {
  let cleaned = rawOutput.trim();

  // Strip fenced markdown blocks if a CLI wrapped its output
  const fenceMatch = /```(?:text|gitcommit|markdown)?\s*([\s\S]*?)```/i.exec(cleaned);
  if (fenceMatch && fenceMatch[1].trim()) {
    cleaned = fenceMatch[1].trim();
  }

  // Strip common conversational prefixes
  const lines = cleaned
    .split(/\r?\n/)
    .filter((line, idx) => {
      if (idx === 0 && /^(here('s| is) (the |your |a )?commit message:?)/i.test(line.trim())) {
        return false;
      }
      return true;
    });

  while (lines.length > 0 && !lines[0].trim()) {
    lines.shift();
  }

  const subject = (lines.shift() || '')
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .slice(0, 100);

  while (lines.length > 0 && !lines[0].trim()) {
    lines.shift();
  }

  const body = lines.join('\n').trim();
  return { subject, body };
}

export function generateOfflineHeuristicCommit(
  entries: GitFileEntry[],
  rawDiff: string,
  style: CommitStyle
): { subject: string; body: string } {
  if (entries.length === 0) {
    return { subject: 'chore: update repository files', body: '' };
  }

  const paths = entries.map((e) => e.path);
  const allDocs = paths.every((p) => /\.(md|mdx|txt|rst)$/i.test(p) || /^docs\//i.test(p));
  const allTests = paths.every((p) => /(^|\/)(test|tests|__tests__|spec)(\/|\.)|\.(test|spec)\.[jt]sx?$/i.test(p));
  const allConfig = paths.every((p) =>
    /(^|\/)(package(-lock)?\.json|tsconfig.*\.json|\.gitignore|\.eslintrc.*|vite\.config.*|Cargo\.toml|build\.gradle.*)$/i.test(p)
  );

  const addedCount = entries.filter((e) => e.status === 'A' || e.untracked).length;
  const deletedCount = entries.filter((e) => e.status === 'D').length;
  const hasFixSignal = /\b(fix|bug|error|crash|null|timeout|patch|resolve)\b/i.test(rawDiff);

  let commitType = 'chore';
  if (allDocs) commitType = 'docs';
  else if (allTests) commitType = 'test';
  else if (allConfig) commitType = 'chore';
  else if (hasFixSignal && addedCount === 0) commitType = 'fix';
  else if (addedCount > 0 && addedCount >= entries.length / 2) commitType = 'feat';
  else if (deletedCount === entries.length) commitType = 'chore';
  else commitType = hasFixSignal ? 'fix' : 'refactor';

  // Infer concise scope from common folder or single file stem
  const scope = inferDominantScope(paths);

  // Extract up to 2 notable added symbol names from diff
  const symbolMatches = Array.from(
    rawDiff.matchAll(/^\+\s*(?:export\s+)?(?:async\s+)?(?:function|class|interface|type|const)\s+([A-Za-z0-9_]{3,32})/gm)
  )
    .map((m) => m[1])
    .filter((v, i, arr) => arr.indexOf(v) === i)
    .slice(0, 2);

  let actionPhrase = '';
  if (entries.length === 1) {
    const base = path.posix.basename(paths[0]);
    const verb =
      entries[0].status === 'A' || entries[0].untracked
        ? 'add'
        : entries[0].status === 'D'
          ? 'remove'
          : 'update';
    actionPhrase =
      symbolMatches.length > 0
        ? `${verb} ${base} (${symbolMatches.join(', ')})`
        : `${verb} ${base}`;
  } else {
    const verb =
      addedCount === entries.length
        ? 'add'
        : deletedCount === entries.length
          ? 'remove'
          : commitType === 'fix'
            ? 'resolve issues in'
            : 'update';
    const shortList = paths
      .slice(0, 2)
      .map((p) => path.posix.basename(p))
      .join(' and ');
    const more = paths.length > 2 ? ` (+${paths.length - 2} more)` : '';
    actionPhrase = `${verb} ${shortList}${more}`;
  }

  const subject =
    style === 'concise'
      ? capitalizeFirst(actionPhrase).slice(0, 72)
      : `${commitType}${scope ? `(${scope})` : ''}: ${actionPhrase}`.slice(0, 72);

  if (style === 'concise' || (style === 'conventional' && entries.length <= 1)) {
    return { subject, body: '' };
  }

  const bullets = entries.slice(0, 6).map((e) => {
    const label =
      e.status === 'A' || e.untracked
        ? 'Add'
        : e.status === 'D'
          ? 'Remove'
          : e.status === 'R'
            ? 'Rename'
            : 'Update';
    const statSuffix =
      e.additions || e.deletions ? ` (+${e.additions}/-${e.deletions})` : '';
    return `- ${label} ${e.path}${statSuffix}`;
  });
  if (entries.length > 6) {
    bullets.push(`- ...and ${entries.length - 6} additional file(s)`);
  }

  return {
    subject,
    body: bullets.join('\n'),
  };
}

function inferDominantScope(paths: string[]): string | null {
  if (paths.length === 1) {
    const stem = path.posix.basename(paths[0], path.posix.extname(paths[0]));
    if (stem && !['index', 'README', 'package', 'tsconfig'].includes(stem) && stem.length <= 18) {
      return stem.toLowerCase();
    }
  }
  const counts = new Map<string, number>();
  for (const p of paths) {
    const segs = p.replace(/\\/g, '/').split('/').filter(Boolean);
    if (segs.length >= 2) {
      const candidate = segs[0] === 'src' && segs.length >= 3 ? segs[1] : segs[0];
      counts.set(candidate, (counts.get(candidate) || 0) + 1);
    }
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [k, c] of counts.entries()) {
    if (c > bestCount) {
      best = k;
      bestCount = c;
    }
  }
  if (best && bestCount >= Math.ceil(paths.length * 0.6) && best.length <= 18) {
    return best.toLowerCase().replace(/[^a-z0-9_-]/g, '');
  }
  return null;
}

function capitalizeFirst(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

export function suggestAtomicCommitGroups(snapshot: GitRepoSnapshot): AtomicCommitGroup[] {
  const allMap = new Map<string, GitFileEntry>();
  for (const f of [...snapshot.stagedFiles, ...snapshot.unstagedFiles]) {
    if (!allMap.has(f.path)) {
      allMap.set(f.path, f);
    }
  }
  const entries = Array.from(allMap.values());
  if (entries.length < 3) {
    return [];
  }

  const buckets = new Map<string, { label: string; prefix: string; files: string[] }>();
  const addBucket = (key: string, label: string, prefix: string, filePath: string) => {
    const b = buckets.get(key) || { label, prefix, files: [] };
    b.files.push(filePath);
    buckets.set(key, b);
  };

  for (const e of entries) {
    const p = e.path;
    if (/\.(md|mdx|txt|rst)$/i.test(p) || /^docs\//i.test(p) || /^media\//i.test(p)) {
      addBucket('docs', 'Docs & Assets', 'docs', p);
    } else if (/(^|\/)(test|tests|__tests__|spec)(\/|\.)|\.(test|spec)\.[jt]sx?$/i.test(p)) {
      addBucket('test', 'Tests & Verification', 'test', p);
    } else if (
      /(^|\/)(package(-lock)?\.json|tsconfig.*\.json|\.gitignore|\.vscodeignore|Cargo\.toml|build\.gradle.*)$/i.test(p)
    ) {
      addBucket('config', 'Build & Config', 'chore(config)', p);
    } else if (/(webview|ui|components|styles|theme|\.css$|\.tsx$)/i.test(p)) {
      addBucket('ui', 'UI & Presentation', 'feat(ui)', p);
    } else {
      addBucket('core', 'Core Logic', 'feat(core)', p);
    }
  }

  if (buckets.size < 2) {
    return [];
  }

  const groups: AtomicCommitGroup[] = [];
  for (const [id, b] of buckets.entries()) {
    const previewNames = b.files
      .slice(0, 2)
      .map((f) => path.posix.basename(f))
      .join(', ');
    const more = b.files.length > 2 ? ` (+${b.files.length - 2} more)` : '';
    groups.push({
      id,
      label: `${b.label} (${b.files.length})`,
      suggestedSubject: `${b.prefix}: update ${previewNames}${more}`.slice(0, 72),
      files: b.files,
    });
  }

  return groups;
}

export class AiCommitEngine {
  public async suggestCommitMessage(
    snapshot: GitRepoSnapshot,
    diffPayload: FilteredDiffPayload,
    preferredProvider: AiProviderId,
    style: CommitStyle,
    redactSecrets: boolean,
    timeoutMs: number = 30000
  ): Promise<CommitSuggestionResult> {
    const entries =
      snapshot.stagedFiles.length > 0 ? snapshot.stagedFiles : snapshot.unstagedFiles;
    const { prompt, redactionCount, promptTokens } = buildRedactedCommitPrompt(
      snapshot,
      diffPayload,
      style,
      redactSecrets
    );

    const installed = detectInstalledAiClis();
    const chosen = this.pickProvider(preferredProvider, installed);

    if (chosen === 'offline') {
      const offline = generateOfflineHeuristicCommit(entries, diffPayload.rawDiff, style);
      return {
        subject: offline.subject,
        body: offline.body,
        providerUsed: 'offline',
        redactionCount,
        promptTokens,
        redactedPromptPreview: prompt,
        fallbackReason:
          preferredProvider !== 'offline' && preferredProvider !== 'auto'
            ? `"${preferredProvider}" CLI was not found on local PATH; used Offline Heuristic.`
            : undefined,
      };
    }

    const cliStatus = installed[chosen];
    try {
      const rawOut = await this.invokeCliOverStdin(
        chosen,
        cliStatus.binaryPath || chosen,
        prompt,
        snapshot.repoRoot,
        timeoutMs
      );
      const parsed = parseRawCommitOutput(rawOut);
      if (!parsed.subject) {
        throw new Error(`Empty response from ${chosen} CLI.`);
      }
      return {
        subject: parsed.subject,
        body: parsed.body,
        providerUsed: chosen,
        redactionCount,
        promptTokens,
        redactedPromptPreview: prompt,
      };
    } catch (err) {
      const offline = generateOfflineHeuristicCommit(entries, diffPayload.rawDiff, style);
      return {
        subject: offline.subject,
        body: offline.body,
        providerUsed: 'offline',
        redactionCount,
        promptTokens,
        redactedPromptPreview: prompt,
        fallbackReason: `${chosen} CLI failed (${err instanceof Error ? err.message : String(err)}); fell back to Offline Heuristic.`,
      };
    }
  }

  private pickProvider(
    preferred: AiProviderId,
    installed: Record<ConcreteProviderId, LocalCliStatus>
  ): ConcreteProviderId {
    if (preferred === 'offline') {
      return 'offline';
    }
    if (preferred !== 'auto') {
      return installed[preferred]?.installed ? preferred : 'offline';
    }
    for (const candidate of ['codex', 'claude', 'gemini'] as const) {
      if (installed[candidate]?.installed) {
        return candidate;
      }
    }
    return 'offline';
  }

  private invokeCliOverStdin(
    provider: 'codex' | 'claude' | 'gemini',
    binaryPath: string,
    stdinPrompt: string,
    cwd: string,
    timeoutMs: number
  ): Promise<string> {
    const args =
      provider === 'codex'
        ? ['exec', '-']
        : provider === 'claude'
          ? ['-p', 'Read the redacted git diff from stdin and output ONLY the raw commit message.', '--output-format', 'text']
          : ['-p', 'Read the redacted git diff from stdin and output ONLY the raw commit message.'];

    return new Promise((resolve, reject) => {
      let child: ChildProcess | null = null;
      let settled = false;
      let stdout = '';
      let stderr = '';

      const cleanup = () => {
        if (!child) return;
        try {
          child.stdin?.destroy();
          child.stdout?.destroy();
          child.stderr?.destroy();
        } catch {
          // ignore
        }
        const pid = child.pid;
        try {
          if (pid && process.platform !== 'win32') {
            process.kill(-pid, 'SIGTERM');
          } else {
            child.kill('SIGTERM');
          }
        } catch {
          // already exited
        }
      };

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(`Timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      try {
        child = spawn(binaryPath, args, {
          cwd,
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
          detached: process.platform !== 'win32',
          env: { ...process.env, CI: '1' },
        });
      } catch (spawnErr) {
        clearTimeout(timer);
        reject(spawnErr);
        return;
      }

      child.stdout?.on('data', (chunk: Buffer) => {
        if (stdout.length < 64 * 1024) {
          stdout += chunk.toString('utf8');
        }
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        if (stderr.length < 8 * 1024) {
          stderr += chunk.toString('utf8');
        }
      });

      child.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        reject(err);
      });

      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        if (code !== 0 && !stdout.trim()) {
          reject(new Error(stderr.trim().slice(0, 200) || `Exited with code ${code}`));
          return;
        }
        resolve(stdout);
      });

      // Pipe redacted diff strictly via stdin (invisible to ps aux, immune to ARG_MAX)
      try {
        child.stdin?.write(stdinPrompt, 'utf8');
        child.stdin?.end();
      } catch (writeErr) {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          cleanup();
          reject(writeErr);
        }
      }
    });
  }
}
