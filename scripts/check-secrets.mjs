#!/usr/bin/env node
// Blocks secrets and personal data from entering the repository. No dependencies.
//
//   node scripts/check-secrets.mjs --staged   what is about to be committed (pre-commit hook)
//   node scripts/check-secrets.mjs --push     commits about to be pushed, refs on stdin (pre-push hook)
//   node scripts/check-secrets.mjs --all      every tracked file (CI)
//
// Mark a reviewed false positive by adding `secret-scan:allow` to the same line.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ALLOW_MARKER = 'secret-scan:allow';

const BLOCKED_FILES = [
  [/(^|\/)\.env(\.(?!example$)[^/]*)?$/, 'environment file'],
  [/(^|\/)wrangler\.toml$/, 'private Cloudflare config'],
  [/\.(pem|key|p12|pfx)$/i, 'key file'],
  [/\.(db|sqlite3?)(-wal|-shm)?$/i, 'database'],
  [/^data\//, 'local data directory'],
  [/(^|\/)\.sensitive-terms$/, 'private term list'],
];

const RULES = [
  // Requires key material: code and docs mention the bare header legitimately
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----(\\n|\s)*[A-Za-z0-9+/=]{40,}/],
  ['private key', /^\+?\s*["'`]?MII[A-Za-z0-9+/]{50,}/],
  ['JSON Web Token', /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{20,}/],
  ['GitHub token', /\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_\w{60,})/],
  ['Google credential', /\b(AIza[\w-]{35}|GOCSPX-[\w-]{20,}|ya29\.[\w-]{20,})/],
  ['AWS access key', /\b(AKIA|ASIA)[A-Z0-9]{16}\b/],
  ['API key', /\bsk-[\w-]{24,}/],
  ['Slack token', /\bxox[abprs]-[\w-]{10,}/],
  ['OpenTelematics access token', /\bot_(pat|shr)_[0-9a-f]{40,}/],
  ['Tesla token', /\b(NA|EU|CN)_[0-9a-f]{60,}/],
  ['Cloudflare resource ID', /\b(database_id|account_id|zone_id|id)\s*=\s*["'][0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}["']/i],
  ['hard-coded secret', /\b[A-Z_]*(SECRET|TOKEN|PASSWORD|ENCRYPTION_KEY|API_KEY)\s*[=:]\s*["']?[A-Za-z0-9+/_-]*(?=[A-Za-z+/_-]*\d)[A-Za-z0-9+/]{32,}/],
  ['personal email address', /\b[\w.+-]+@(gmail|googlemail|outlook|hotmail|live|icloud|me|yahoo|proton|protonmail|gmx|web)\.(com|me|de|net|ch|co\.uk)\b/i],
  ['home directory path', /(\/Users|\/home)\/(?!(node|user|username|you|runner|pi)\b)[a-z][\w.-]+\//i],
];

const VIN = /\b(5YJ|7SA|7G2|LRW|XP7|SFZ|YV1|YV4|LVY|LYV)[A-HJ-NPR-Z0-9]{14}\b/g;

/** Invented VINs already used in tests, listed here because history cannot carry a marker. */
const TEST_VINS = new Set(['5YJ3E1EA1PF777001']); // secret-scan:allow

/** Serial numbers such as 000123 or 123456 mark made-up VINs used in tests and docs. */
function isPlaceholderVin(vin) {
  return TEST_VINS.has(vin) || /(000\d{3}|123456|(\d)\2{5})$/.test(vin);
}

/**
 * @param {string} text
 * @param {readonly string[]} privateTerms
 * @returns {string[]} names of the rules that match; never the matched text
 */
export function findLeaks(text, privateTerms = []) {
  if (text.includes(ALLOW_MARKER)) return [];
  const found = RULES.filter(([, re]) => re.test(text)).map(([name]) => name);
  if ([...text.matchAll(VIN)].some(([vin]) => !isPlaceholderVin(vin))) found.push('vehicle VIN');
  const lower = text.toLowerCase();
  if (privateTerms.some((term) => lower.includes(term.toLowerCase()))) {
    found.push('value from your private config');
  }
  return [...new Set(found)];
}

/** @param {string} file */
export function blockedFileReason(file) {
  return BLOCKED_FILES.find(([re]) => re.test(file))?.[1] ?? null;
}

/**
 * Values that only exist in this checkout's private, gitignored files. Values also present in
 * the public templates are not private.
 * @param {string} root
 */
export function loadPrivateTerms(root) {
  const read = (file) => {
    const full = path.join(root, file);
    return existsSync(full) ? readFileSync(full, 'utf8') : '';
  };
  const withoutComments = (text) => text.replace(/^\s*#.*$/gm, '');
  const terms = new Set();

  const template = read('apps/cloudflare/wrangler.toml.example');
  const config = withoutComments(read('apps/cloudflare/wrangler.toml'));
  for (const [, value] of config.matchAll(/["']([^"'\n]+)["']/g)) {
    if (template.includes(value)) continue;
    // IDs, and anything with a domain. Ordinary words would block normal code.
    if (/^[0-9a-f-]{32,36}$/i.test(value)) terms.add(value);
    const host = value.match(/(?:https?:\/\/)?((?:[\w-]+\.)+[a-z]{2,})(?:[/:]|$)/i)?.[1];
    if (host) terms.add(host);
  }

  for (const [, key, value] of withoutComments(read('.env')).matchAll(/^\s*(\w+)=["']?([^"'\n]*)/gm)) {
    if (/SECRET|KEY|TOKEN|CLIENT_ID/.test(key) && value.trim().length >= 8) terms.add(value.trim());
    if (key === 'ALLOWED_OAUTH_EMAILS') {
      for (const email of value.split(',')) if (email.includes('@')) terms.add(email.trim());
    }
    const host = key === 'PUBLIC_BASE_URL' && value.match(/^https?:\/\/([^/:\s]+)/)?.[1];
    if (host && host !== 'localhost' && !host.endsWith('example.com')) terms.add(host);
  }

  for (const line of withoutComments(read('.sensitive-terms')).split('\n')) {
    if (line.trim().length >= 3) terms.add(line.trim());
  }
  return [...terms];
}

const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024 });

/** Yields each added line of a patch with its file and line number. */
export function* addedLines(patch) {
  let file = '';
  let line = 0;
  let inHunk = false;
  for (const raw of patch.split('\n')) {
    if (raw.startsWith('diff --git ')) {
      inHunk = false;
    } else if (!inHunk && raw.startsWith('+++ ')) {
      file = raw.slice(4).replace(/^"?b\//, '').replace(/"?\t?$/, '');
    } else if (raw.startsWith('@@ ')) {
      inHunk = true;
      line = Number(raw.match(/\+(\d+)/)?.[1] ?? 0);
    } else if (inHunk && raw.startsWith('+')) {
      yield { file, line, text: raw.slice(1) };
      line += 1;
    }
  }
}

const DIFF_FLAGS = ['--no-color', '--no-ext-diff', '--no-textconv', '--unified=0'];
const nulList = (text) => text.split('\0').filter(Boolean);

function scanPatch(patch, terms, report) {
  for (const { file, line, text } of addedLines(patch)) {
    for (const name of findLeaks(text, terms)) report(`${file}:${line}`, name);
  }
}

function scanNames(files, report) {
  for (const file of files) {
    const reason = blockedFileReason(file);
    if (reason) report(file, reason);
  }
}

function scanStaged(terms, report) {
  scanNames(nulList(git('diff', '--cached', '--name-only', '--diff-filter=d', '-z')), report);
  scanPatch(git('diff', '--cached', '--diff-filter=d', ...DIFF_FLAGS), terms, report);
}

function scanPush(terms, report) {
  const refs = readFileSync(0, 'utf8').trim().split('\n').filter(Boolean);
  const commits = new Set();
  for (const ref of refs) {
    const [, localSha, , remoteSha] = ref.split(' ');
    if (/^0+$/.test(localSha)) continue; // branch deletion
    let known = ['--not', '--remotes'];
    if (!/^0+$/.test(remoteSha)) {
      try {
        git('cat-file', '-e', `${remoteSha}^{commit}`);
        known = ['--not', remoteSha];
      } catch {
        // The remote has commits we have not fetched: check everything not on a known remote
      }
    }
    for (const sha of git('rev-list', localSha, ...known).split('\n').filter(Boolean)) commits.add(sha);
  }
  // Each commit separately: a secret removed by a later commit is still published in history
  for (const sha of commits) {
    const at = (where, name) => report(`${sha.slice(0, 8)} ${where}`, name);
    scanNames(
      nulList(git('diff-tree', '--root', '-m', '-r', '--no-commit-id', '--name-only', '--diff-filter=d', '-z', sha)),
      at,
    );
    scanPatch(git('diff-tree', '--root', '-m', '-p', '--no-commit-id', '--diff-filter=d', ...DIFF_FLAGS, sha), terms, at);
    for (const name of findLeaks(git('log', '-1', '--format=%an%n%ae%n%cn%n%ce%n%B', sha), terms)) {
      at('(author or commit message)', name);
    }
  }
}

function scanAll(terms, report) {
  const files = nulList(git('ls-files', '-z'));
  scanNames(files, report);
  for (const file of files) {
    if (!existsSync(file)) continue;
    const content = readFileSync(file);
    if (content.includes(0)) continue; // binary
    content
      .toString('utf8')
      .split('\n')
      .forEach((text, i) => {
        for (const name of findLeaks(text, terms)) report(`${file}:${i + 1}`, name);
      });
  }
}

function main() {
  const scan = { '--staged': scanStaged, '--push': scanPush, '--all': scanAll }[process.argv[2]];
  if (!scan) {
    console.error('Usage: check-secrets.mjs --staged | --push | --all');
    process.exit(2);
  }
  process.chdir(git('rev-parse', '--show-toplevel').trim());

  const problems = new Set();
  scan(loadPrivateTerms('.'), (where, name) => problems.add(`  ${where}  ${name}`));
  if (problems.size === 0) return;

  console.error('\nBlocked: possible secret or personal data (values not shown):\n');
  for (const problem of problems) console.error(problem);
  console.error(
    `\nRemove it, or add "${ALLOW_MARKER}" to the line if it is harmless.` +
      (scan === scanPush
        ? '\nIt is in your commit history: amend or rebase, because a new commit does not remove it.'
        : '') +
      '\nIf a real secret was ever pushed, replace it; deleting it is not enough.\n',
  );
  process.exit(1);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
