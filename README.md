<div align="center">
  <img src="https://raw.githubusercontent.com/Ahmwajih/git-pulse/main/media/icon.png" alt="Git Pulse AI" width="96" height="96" />

  <h1>Git Pulse AI</h1>

  <p>
    <strong>Fast, privacy-first Git staging, <code>.gitignore</code> protection, pre-commit secret scanning, and AI commit messages — without opening a terminal.</strong><br />
    No external AI servers, no API keys to paste, and under 15 MB of RAM. Uses the <strong>Codex</strong>, <strong>Claude Code</strong>, or <strong>Gemini CLI</strong> already installed on your machine (or 100% offline mode).
  </p>
</div>

---

## Why Git Pulse AI?

Heavy Git suites often eat `150–400 MB` of RAM with background blame overlays and ask you to pay for a cloud AI subscription just to write a commit message.

**Git Pulse AI** does one job cleanly and fast:

- **Bring your own local CLI (zero proprietary AI backend):** We do not run an AI server or proxy. When you click **Suggest Commit**, Git Pulse AI pipes a **secret-redacted diff over `stdin`** directly into the `codex`, `claude`, or `gemini` CLI already authenticated on your machine—or falls back to a built-in **Offline Heuristic** generator with zero external calls.
- **Pre-Commit Secret & `.gitignore` Shield:** Scans staged diffs for leaked tokens, private keys, database passwords, and unresolved merge conflicts before you commit, and spots untracked `.env` or build artifacts (`*.vsix`, `dist/`, `*.jks`) with a 1-click **`+ .gitignore`** button.
- **Ultra-lightweight (`< 15 MB` RAM):** Zero runtime npm dependencies, single-pass `git status --porcelain=v2` updates (`~15 ms`), no background polling, and a lazy Webview that unloads whenever hidden.

---

## See It in Action

![Git Pulse AI — Branch Sync, Pre-Commit Guard, AI Commit Composer & Staging](https://raw.githubusercontent.com/Ahmwajih/git-pulse/main/media/dashboard-preview.png)

---

## Key Features

- **Branch & Remote Bar:** See current branch, upstream (`origin/...`), `↑ ahead / ↓ behind` counts, switch or create branches, **Fetch**, **Pull**, and **Push** in one click.
- **Selective File Staging & `.gitignore` Actions:** Stage or unstage individual files via checkboxes, **Stage All**, click any path to inspect the file, add untracked artifacts straight to `.gitignore`, or untrack previously committed files matching `.gitignore` (`git rm --cached`).
- **Transparent `stdin` Privacy Redaction:** Automatically masks API keys, PATs, Bearer tokens, private keys, and `.env` credentials with `[REDACTED_SECRET]` *before* invoking your local CLI—with an **Inspect Stdin** viewer so you can verify exactly what was sent.
- **Smart Noise Filtering:** Skips lockfiles (`package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`), minified bundles, and binaries from the AI prompt so commit suggestions stay fast and focused.
- **Atomic Commit Splitter:** When changes span multiple scopes (e.g., Core Logic, Tests, and Docs), offers 1-click **Stage Group** presets so you can land clean, atomic commits.

---

## Quick Start

1. Open the **Git Pulse AI** icon in the Activity Bar (or click the branch pill in the bottom status bar).
2. Review any `.gitignore` or secret advisories in the **Pre-Commit Guard** card.
3. Check the files you want to stage (or click **Stage All**).
4. Pick your provider (`Auto`, `Codex`, `Claude`, `Gemini`, or `Offline`), click **Suggest Commit**, tweak if needed, and hit **Commit & Push**.

---

## Commands & Settings

| Command | Description |
| :--- | :--- |
| `Git Pulse: Refresh Git Status` | Refresh repository, branch, staging, and pre-commit scan state |
| `Git Pulse: Suggest Commit Message` | Generate a commit message from staged (or working) changes |
| `Git Pulse: Open Git & Commit Manager` | Focus the Git Pulse AI sidebar |

| Setting | Default | Description |
| :--- | :--- | :--- |
| `gitPulse.aiProvider` | `"auto"` | Local CLI to use (`auto`, `codex`, `claude`, `gemini`, or `offline`) |
| `gitPulse.commitStyle` | `"conventional"` | Commit format (`conventional`, `concise`, or `detailed`) |
| `gitPulse.privacyRedactSecrets` | `true` | Redact secrets, tokens, and `.env` values from diffs before AI CLI invocation |
| `gitPulse.runPreCommitCheck` | `true` | Block commits when staged changes contain leaked secrets or conflict markers |

---

## Privacy & Security

- **Zero telemetry & zero cloud proxy.** Git Pulse AI has no backend servers and never transmits telemetry.
- **`stdin`-only CLI piping.** Diffs are piped over `stdin` rather than passed as command-line arguments, keeping code out of `ps aux` process listings and avoiding OS argument limits.
- **Workspace Trust aware.** External CLI invocation and repository `.git/hooks` execution are automatically disabled in untrusted workspaces.

## License

MIT
