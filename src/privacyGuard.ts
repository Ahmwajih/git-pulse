import * as path from 'path';
import { computeSuggestedIgnorePattern, GitRepoSnapshot } from './gitService';

export type SecuritySeverity = 'blocker' | 'warning';

export interface SecurityFinding {
  id: string;
  severity: SecuritySeverity;
  category: 'secret' | 'conflict' | 'sensitive-file' | 'gitignore-drift' | 'unignored-artifact';
  filePath: string;
  line?: number;
  title: string;
  detail: string;
  suggestedIgnorePattern?: string;
  canUntrackCached?: boolean;
}

export interface RepoSecurityReport {
  passed: boolean;
  blockerCount: number;
  warningCount: number;
  findings: SecurityFinding[];
}

export interface RedactedDiffResult {
  redactedText: string;
  redactionCount: number;
  estimatedTokens: number;
}

const SENSITIVE_FILENAME_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /(^|\/)\.env(\.(?!example$|sample$|template$)[A-Za-z0-9._-]+)?$/i, label: 'Environment secret file (.env)' },
  { re: /\.(pem|key|p12|pfx|jks|keystore)$/i, label: 'Private key or keystore file' },
  { re: /(^|\/)(id_rsa|id_ed25519|id_ecdsa)$/i, label: 'SSH private key' },
  { re: /credentials.*\.(txt|json|ya?ml)$/i, label: 'Credentials file' },
];

const UNIGNORED_ARTIFACT_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\.vsix$/i, label: 'Packaged VSIX binary artifact' },
  { re: /(^|\/)node_modules(\/|$)/, label: 'node_modules directory' },
  { re: /(^|\/)(dist|out|build|\.gradle)(\/|$)/, label: 'Build output artifact' },
];

const PLACEHOLDER_VALUE_RE =
  /^(your[_-]|example|sample|placeholder|changeme|replace[_-]?me|xxx+|•••+|\*{3,}|\[REDACTED_SECRET\]|null|undefined|true|false|none|test|dummy|localhost)/i;

interface SecretRule {
  label: string;
  regex: RegExp;
  replaceFn?: (match: string, ...groups: string[]) => string;
}

const SECRET_RULES: readonly SecretRule[] = [
  {
    label: 'PEM Private Key',
    regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/g,
    replaceFn: () => '[REDACTED_PRIVATE_KEY_BLOCK]',
  },
  {
    label: 'PEM Private Key Header',
    regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/g,
  },
  {
    label: 'GitHub Access Token',
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  },
  {
    label: 'GitHub Fine-Grained PAT',
    regex: /\bgithub_pat_[A-Za-z0-9_]{22,}\b/g,
  },
  {
    label: 'OpenAI / Anthropic Secret Key',
    regex: /\bsk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{20,}\b/g,
  },
  {
    label: 'AWS Access Key ID',
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  },
  {
    label: 'Google API Key',
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/g,
  },
  {
    label: 'Slack Token',
    regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  },
  {
    label: 'Service API Token (Grafana / Supabase / Sentry / Linear)',
    regex: /\b(?:glsa_[A-Za-z0-9_]{20,}|sbp_[A-Za-z0-9]{20,}|sntryu_[A-Za-z0-9_]{20,}|lin_api_[A-Za-z0-9]{20,})\b/g,
  },
  {
    label: 'Database Connection URI Password',
    regex: /\b((?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis|rediss):\/\/[^/\s:@]+:)([^/\s@]+)(@)/gi,
    replaceFn: (_m, prefix, _secret, suffix) => `${prefix}[REDACTED_SECRET]${suffix}`,
  },
  {
    label: 'Authorization Bearer Token',
    regex: /(Bearer\s+)([A-Za-z0-9._~+/=-]{18,})/gi,
    replaceFn: (_m, prefix) => `${prefix}[REDACTED_SECRET]`,
  },
];

const GENERIC_ASSIGNMENT_RE =
  /\b([A-Za-z0-9_]*(?:api[_-]?key|secret|password|passwd|pwd|access[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key)[A-Za-z0-9_]*)(\s*[:=]\s*["']?)([^"'\s,;}{]{8,})(["']?)/gi;

export function redactDiffForAi(rawDiff: string, redactEnabled: boolean = true): RedactedDiffResult {
  if (!rawDiff) {
    return { redactedText: '', redactionCount: 0, estimatedTokens: 0 };
  }
  if (!redactEnabled) {
    return {
      redactedText: rawDiff,
      redactionCount: 0,
      estimatedTokens: Math.ceil(rawDiff.length / 3.7),
    };
  }

  let working = rawDiff;
  let redactionCount = 0;

  for (const rule of SECRET_RULES) {
    const clone = new RegExp(rule.regex.source, rule.regex.flags);
    working = working.replace(clone, (...args) => {
      redactionCount++;
      if (rule.replaceFn) {
        return rule.replaceFn(args[0], ...(args.slice(1) as string[]));
      }
      return '[REDACTED_SECRET]';
    });
  }

  working = working.replace(
    GENERIC_ASSIGNMENT_RE,
    (fullMatch, keyPart: string, sepPart: string, valPart: string, closeQuote: string) => {
      if (PLACEHOLDER_VALUE_RE.test(valPart)) {
        return fullMatch;
      }
      redactionCount++;
      return `${keyPart}${sepPart}[REDACTED_SECRET]${closeQuote}`;
    }
  );

  return {
    redactedText: working,
    redactionCount,
    estimatedTokens: Math.ceil(working.length / 3.7),
  };
}

export function auditRepoSecurity(
  snapshot: GitRepoSnapshot,
  rawStagedDiff: string
): RepoSecurityReport {
  const findings: SecurityFinding[] = [];
  const seenKeys = new Set<string>();

  const pushFinding = (f: SecurityFinding) => {
    if (seenKeys.has(f.id)) return;
    seenKeys.add(f.id);
    findings.push(f);
  };

  // 1. Check staged files for sensitive filenames (.env, *.jks, *.pem, credentials)
  for (const staged of snapshot.stagedFiles) {
    if (staged.status === 'D') continue;
    for (const rule of SENSITIVE_FILENAME_PATTERNS) {
      if (rule.re.test(staged.path)) {
        pushFinding({
          id: `staged-file:${staged.path}`,
          severity: 'blocker',
          category: 'sensitive-file',
          filePath: staged.path,
          title: `${rule.label} is staged for commit`,
          detail: `Unstage "${staged.path}" and add "${staged.suggestedIgnorePattern}" to .gitignore.`,
          suggestedIgnorePattern: staged.suggestedIgnorePattern,
        });
      }
    }
  }

  // 2. Scan added lines in staged diff for secrets and conflict markers
  if (rawStagedDiff) {
    let currentFile = '';
    let currentNewLine = 0;

    for (const line of rawStagedDiff.split(/\r?\n/)) {
      if (line.startsWith('+++ b/')) {
        currentFile = line.slice(6).trim();
        continue;
      }
      if (line.startsWith('@@ ')) {
        const m = /\+(\d+)/.exec(line);
        currentNewLine = m ? Number(m[1]) - 1 : 0;
        continue;
      }
      if (line.startsWith('+') && !line.startsWith('+++')) {
        currentNewLine++;
        const addedContent = line.slice(1);

        // Merge conflict markers
        if (/^(<<<<<<<|=======|>>>>>>>)(\s|$)/.test(addedContent)) {
          pushFinding({
            id: `conflict:${currentFile}:${currentNewLine}`,
            severity: 'blocker',
            category: 'conflict',
            filePath: currentFile || '(staged)',
            line: currentNewLine,
            title: 'Unresolved Git merge conflict marker',
            detail: `Line ${currentNewLine} contains "${addedContent.slice(0, 24)}".`,
          });
          continue;
        }

        // Known secret formats
        for (const rule of SECRET_RULES) {
          const singleRe = new RegExp(rule.regex.source, rule.regex.flags.replace('g', ''));
          if (singleRe.test(addedContent)) {
            pushFinding({
              id: `secret:${rule.label}:${currentFile}:${currentNewLine}`,
              severity: 'blocker',
              category: 'secret',
              filePath: currentFile || '(staged)',
              line: currentNewLine,
              title: `Potential ${rule.label} detected`,
              detail: `Staged line ${currentNewLine} in "${path.basename(currentFile)}" matches a secret signature.`,
            });
          }
        }

        // Generic secret assignment
        const genericSingle = new RegExp(GENERIC_ASSIGNMENT_RE.source, 'i');
        const genericMatch = genericSingle.exec(addedContent);
        if (genericMatch && !PLACEHOLDER_VALUE_RE.test(genericMatch[3])) {
          pushFinding({
            id: `secret:generic:${currentFile}:${currentNewLine}`,
            severity: 'blocker',
            category: 'secret',
            filePath: currentFile || '(staged)',
            line: currentNewLine,
            title: `Hardcoded credential "${genericMatch[1]}"`,
            detail: `Staged line ${currentNewLine} assigns a non-placeholder secret literal.`,
          });
        }
      } else if (!line.startsWith('-')) {
        currentNewLine++;
      }
    }
  }

  // 3. Check untracked/unstaged files for missing .gitignore rules (sensitive or build artifacts)
  for (const item of snapshot.unstagedFiles) {
    if (!item.untracked) continue;
    for (const rule of SENSITIVE_FILENAME_PATTERNS) {
      if (rule.re.test(item.path)) {
        pushFinding({
          id: `unignored-secret:${item.path}`,
          severity: 'warning',
          category: 'unignored-artifact',
          filePath: item.path,
          title: `Unignored ${rule.label}`,
          detail: `"${item.path}" is untracked and not covered by .gitignore.`,
          suggestedIgnorePattern: item.suggestedIgnorePattern,
        });
      }
    }
    for (const rule of UNIGNORED_ARTIFACT_PATTERNS) {
      if (rule.re.test(item.path)) {
        pushFinding({
          id: `unignored-artifact:${item.suggestedIgnorePattern}`,
          severity: 'warning',
          category: 'unignored-artifact',
          filePath: item.path,
          title: `${rule.label} not in .gitignore`,
          detail: `Consider adding "${item.suggestedIgnorePattern}" to .gitignore.`,
          suggestedIgnorePattern: item.suggestedIgnorePattern,
        });
      }
    }
  }

  // 4. Tracked files that match .gitignore rules (need git rm --cached)
  for (const trackedIgnored of snapshot.trackedButIgnored.slice(0, 6)) {
    pushFinding({
      id: `tracked-ignored:${trackedIgnored}`,
      severity: 'warning',
      category: 'gitignore-drift',
      filePath: trackedIgnored,
      title: 'Tracked file matches .gitignore',
      detail: `"${trackedIgnored}" is ignored in .gitignore but still tracked by Git index.`,
      suggestedIgnorePattern: computeSuggestedIgnorePattern(trackedIgnored),
      canUntrackCached: true,
    });
  }

  const blockerCount = findings.filter((f) => f.severity === 'blocker').length;
  const warningCount = findings.filter((f) => f.severity === 'warning').length;

  return {
    passed: blockerCount === 0,
    blockerCount,
    warningCount,
    findings,
  };
}
