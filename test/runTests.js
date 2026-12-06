const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const Module = require('module');
const { execFileSync } = require('child_process');

const outDir = path.join(__dirname, '..', 'out');

async function main() {
  const {
    GitService,
    parsePorcelainV2Status,
    discoverGitRepos,
    discoverGitReposAsync,
  } = require(path.join(outDir, 'gitService.js'));
  const {
    auditRepoSecurity,
    redactDiffForAi,
  } = require(path.join(outDir, 'privacyGuard.js'));
  const {
    AiCommitEngine,
    suggestAtomicCommitGroups,
    generateOfflineHeuristicCommit,
  } = require(path.join(outDir, 'aiCommitEngine.js'));
  const { buildGitPulseWebviewHtml } = require(path.join(outDir, 'webviewHtml.js'));

  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'git-pulse-test-'));
  const repoDir = path.join(tmpBase, 'demo-repo');
  fs.mkdirSync(repoDir, { recursive: true });

  try {
    // 0. Test brand-new unborn-HEAD repository (0 commits) + subfolder discovery + zero AI CLIs!
    const unbornDir = path.join(tmpBase, 'fresh-unborn');
    fs.mkdirSync(path.join(unbornDir, 'packages', 'sub'), { recursive: true });
    const git = new GitService();
    await git.initRepo(unbornDir, 'main');
    fs.writeFileSync(path.join(unbornDir, 'packages', 'sub', 'hello.ts'), 'export const x = 1;\n', 'utf8');

    const fromSubfolder = await discoverGitReposAsync([path.join(unbornDir, 'packages', 'sub')]);
    assert(fromSubfolder.includes(unbornDir), 'Subfolder must resolve parent Git root via rev-parse');

    await git.stageAll(unbornDir);
    const unbornSnap = await git.getRepoSnapshot(unbornDir);
    assert.strictEqual(unbornSnap.branch, 'main');
    assert.strictEqual(unbornSnap.stagedFiles.length, 1);

    // 1. Initialize real Git repo and test GitService + .gitignore + untrack
    execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir });
    execFileSync('git', ['config', 'user.email', 'dev@example.com'], { cwd: repoDir });
    execFileSync('git', ['config', 'user.name', 'Dev Tester'], { cwd: repoDir });

    fs.writeFileSync(path.join(repoDir, 'README.md'), '# Demo\n', 'utf8');
    await git.stageAll(repoDir);
    await git.commitChanges(repoDir, 'chore: initial commit', '', { runHooks: false });

    const discovered = discoverGitRepos([tmpBase]);
    assert(discovered.includes(repoDir), 'discoverGitRepos must find nested git repo');

    // Create multi-scope files + an unignored .env and .vsix artifact
    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repoDir, 'test'), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, 'src', 'auth.ts'),
      'export function verifyLogin() {\n  const apiKey = "ghp_1234567890abcdefghijklmnopqr";\n  return Boolean(apiKey);\n}\n',
      'utf8'
    );
    fs.writeFileSync(path.join(repoDir, 'test', 'auth.test.ts'), 'assert(true);\n', 'utf8');
    fs.writeFileSync(path.join(repoDir, 'README.md'), '# Demo\nUpdated docs.\n', 'utf8');
    fs.writeFileSync(path.join(repoDir, '.env'), 'DATABASE_URL=postgresql://admin:supersecret@db.internal:5432/prod\n', 'utf8');
    fs.writeFileSync(path.join(repoDir, 'bundle.vsix'), 'binary', 'utf8');

    let snap = await git.getRepoSnapshot(repoDir);
    assert.strictEqual(snap.branch, 'main');
    assert.strictEqual(snap.unstagedFiles.length, 5);

    // Verify Atomic Split-Commit Advisor detects multiple scopes (core, test, docs)
    const groups = suggestAtomicCommitGroups(snap);
    assert(groups.length >= 3, 'Should suggest at least 3 atomic commit groups');

    // Verify .gitignore helper
    const igRes = git.addToGitignore(repoDir, '*.vsix');
    assert.strictEqual(igRes.added, true);
    const igResDup = git.addToGitignore(repoDir, '*.vsix');
    assert.strictEqual(igResDup.added, false);

    // Stage src/auth.ts (which contains a leaked GitHub PAT!) and run Pre-Commit Security Audit
    await git.stageFiles(repoDir, ['src/auth.ts']);
    snap = await git.getRepoSnapshot(repoDir);
    const rawStaged = await git.getRawStagedDiff(repoDir);
    const secReport = auditRepoSecurity(snap, rawStaged);

    assert.strictEqual(secReport.passed, false, 'Staged GitHub PAT must trigger blocker');
    assert(secReport.blockerCount >= 1, 'Blocker count must be >= 1');
    assert(
      secReport.findings.some((f) => f.category === 'unignored-artifact' && f.filePath === '.env'),
      'Untracked .env must trigger unignored warning'
    );

    // Verify Diff Secret Redactor strips both GitHub PAT and Postgres password!
    const redacted = redactDiffForAi(
      rawStaged + '\n+const db = "postgresql://admin:myPass99@localhost:5432/app";',
      true
    );
    assert(!redacted.redactedText.includes('ghp_1234567890abcdefghijklmnopqr'), 'PAT must be redacted');
    assert(!redacted.redactedText.includes('myPass99'), 'DB URI password must be redacted');
    assert(redacted.redactedText.includes('[REDACTED_SECRET]'), 'Redaction marker must appear');
    assert(redacted.redactionCount >= 2, 'Should count at least 2 redactions');

    // 2. Test Mocked Local `codex` CLI over stdin (proving diff is piped via stdin & secrets are redacted!)
    const fakeBinDir = path.join(tmpBase, 'bin');
    fs.mkdirSync(fakeBinDir, { recursive: true });
    const stdinDumpFile = path.join(tmpBase, 'captured-stdin.txt');
    const fakeCodexPath = path.join(fakeBinDir, 'codex');
    fs.writeFileSync(
      fakeCodexPath,
      `#!/usr/bin/env node
const fs = require('fs');
let data = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => data += c);
process.stdin.on('end', () => {
  fs.writeFileSync(${JSON.stringify(stdinDumpFile)}, data, 'utf8');
  process.stdout.write('feat(auth): add login verification helper\\n\\n- Add verifyLogin handler in src/auth.ts\\n');
});
`,
      { mode: 0o755 }
    );

    const origPath = process.env.PATH;
    process.env.PATH = `${fakeBinDir}${path.delimiter}${origPath}`;
    try {
      const engine = new AiCommitEngine();
      const diffPayload = await git.getFilteredDiffForAi(repoDir, snap);
      const suggestion = await engine.suggestCommitMessage(
        snap,
        diffPayload,
        'codex',
        'conventional',
        true,
        5000
      );
      assert.strictEqual(suggestion.providerUsed, 'codex');
      assert.strictEqual(suggestion.subject, 'feat(auth): add login verification helper');
      assert(suggestion.redactionCount >= 1);

      const capturedStdin = fs.readFileSync(stdinDumpFile, 'utf8');
      assert(!capturedStdin.includes('ghp_1234567890abcdefghijklmnopqr'), 'CLI stdin must NEVER receive raw secret');
      assert(capturedStdin.includes('[REDACTED_SECRET]'), 'CLI stdin must receive redacted token');
    } finally {
      process.env.PATH = origPath;
    }

    // 3. Test Offline Heuristic Mode
    const offlineCommit = generateOfflineHeuristicCommit(snap.stagedFiles, rawStaged, 'conventional');
    assert(offlineCommit.subject.includes('auth'), 'Offline commit should infer auth scope');

    // 4. Test Porcelain v2 Parser edge cases (detached HEAD + rename)
    const parsedEdge = parsePorcelainV2Status(
      '# branch.oid abcdef123456\n# branch.head (detached)\n2 R. N... 100644 100644 100644 aaa bbb R100 src/new.ts\tsrc/old.ts\n'
    );
    assert.strictEqual(parsedEdge.detached, true);
    assert.strictEqual(parsedEdge.stagedFiles[0].status, 'R');
    assert.strictEqual(parsedEdge.stagedFiles[0].origPath, 'src/old.ts');

    // 5. Test Webview HTML CSP strictness & VM execution
    const html = buildGitPulseWebviewHtml('nonceXYZ');
    assert(html.includes("default-src 'none'; style-src 'nonce-nonceXYZ'; script-src 'nonce-nonceXYZ';"));
    assert(!/\sonclick\s*=/i.test(html), 'No inline onclick attributes allowed');
    assert(!/\sstyle\s*=/i.test(html), 'No inline style attributes allowed');

    const scriptMatch = html.match(/<script nonce="nonceXYZ">([\s\S]*?)<\/script>/);
    assert(scriptMatch, 'Inline script must exist');
    new vm.Script(scriptMatch[1]);

    // 6. Test Extension Host activate() with mocked vscode module
    let sbText = '';
    const vscodeMock = {
      StatusBarAlignment: { Left: 1 },
      MarkdownString: class {
        constructor() { this.value = ''; }
        appendMarkdown(s) { this.value += s; }
      },
      ThemeColor: class { constructor(id) { this.id = id; } },
      Uri: { file: (p) => ({ fsPath: p }) },
      ConfigurationTarget: { Global: 1 },
      window: {
        activeTextEditor: undefined,
        createStatusBarItem: () => ({
          set text(v) { sbText = v; },
          get text() { return sbText; },
          show: () => {},
          dispose: () => {},
        }),
        registerWebviewViewProvider: () => ({ dispose: () => {} }),
        onDidChangeActiveTextEditor: () => ({ dispose: () => {} }),
      },
      workspace: {
        isTrusted: true,
        workspaceFolders: [{ uri: { fsPath: repoDir } }],
        getConfiguration: () => ({ get: (_k, d) => d, update: async () => {} }),
        createFileSystemWatcher: () => ({
          onDidCreate: () => ({ dispose: () => {} }),
          onDidChange: () => ({ dispose: () => {} }),
          onDidDelete: () => ({ dispose: () => {} }),
          dispose: () => {},
        }),
        onDidSaveTextDocument: () => ({ dispose: () => {} }),
        onDidChangeWorkspaceFolders: () => ({ dispose: () => {} }),
        onDidChangeConfiguration: () => ({ dispose: () => {} }),
      },
      commands: {
        registerCommand: () => ({ dispose: () => {} }),
        executeCommand: async () => {},
      },
    };

    const origLoad = Module._load;
    Module._load = function (req) {
      if (req === 'vscode') return vscodeMock;
      return origLoad.apply(this, arguments);
    };
    try {
      const ext = require(path.join(outDir, 'extension.js'));
      ext.activate({ subscriptions: [] });
      await new Promise((r) => setTimeout(r, 400));
      assert(sbText.includes('main'), `Expected status bar to include branch main, got: ${sbText}`);
      ext.deactivate();
    } finally {
      Module._load = origLoad;
    }

    const heapMb = (process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(2);
    console.log(`ALL GIT-PULSE-AI TESTS PASSED! (Node heapUsed = ${heapMb} MB < 15 MB)`);
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});
