import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript tooling without type declarations
import { blockedFileReason, findLeaks } from '../../../scripts/check-secrets.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
// Assembled at runtime so this file does not trip the scanner itself
const join = (...parts: string[]) => parts.join('');
const HEX64 = '9f2c4e7ab1d05386'.repeat(4);

describe('findLeaks', () => {
  it.each([
    ['private key', join('-----BEGIN PRIVATE', ' KEY-----\\n', 'MIGHAgEAMBMGByqGSM49'.repeat(3))],
    ['JSON Web Token', join('eyJhbGciOiJI', 'UzI1NiJ9.eyJzdWIiOiIxMjM0', 'In0.', 'a1b2c3d4'.repeat(4))],
    ['GitHub token', join('ghp', '_', 'a1B2'.repeat(10))],
    ['OpenTelematics access token', join('ot', '_pat_', HEX64)],
    ['Cloudflare resource ID', join('database', '_id = "', HEX64.slice(0, 32), '"')],
    ['hard-coded secret', join('SESSION', '_SECRET=', HEX64)],
    ['personal email address', join('someone', '@', 'gmail.com')],
    ['home directory path', join('/Use', 'rs/jane/project/file')],
    ['vehicle VIN', join('5YJ3E1EA', '1PF246813')],
  ])('detects a %s', (name, text) => {
    expect(findLeaks(text)).toContain(name);
  });

  it.each([
    'ENCRYPTION_KEY=',
    'SESSION_SECRET=${SESS_SECRET}',
    'SESSION_SECRET: "${SESSION_SECRET:-}"',
    'database_id = "REPLACE_WITH_YOUR_D1_DATABASE_ID"',
    "email: 'owner@example.com'",
    "vin: '7PDSGABA0PN000001'",
    'const sessionSecret = process.env.SESSION_SECRET?.trim();',
  ])('accepts %j', (text) => {
    expect(findLeaks(text)).toEqual([]);
  });

  it('detects private terms in any case, and honours the allow marker', () => {
    expect(findLeaks('see https://Car.MyHome.net/', ['car.myhome.net'])).toHaveLength(1);
    expect(findLeaks(join('a@', 'gmail.com // secret-scan', ':allow'))).toEqual([]);
  });

  it('blocks private files but not their templates', () => {
    for (const file of ['.env', 'apps/node/.env.local', 'apps/cloudflare/wrangler.toml', 'a/b.pem', 'data/x.txt', 'x.db-wal']) {
      expect(blockedFileReason(file), file).not.toBeNull();
    }
    for (const file of ['.env.example', 'apps/cloudflare/wrangler.toml.example', 'src/data/x.ts']) {
      expect(blockedFileReason(file), file).toBeNull();
    }
  });
});

describe('git hooks', () => {
  let dir: string;
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_SYSTEM: '/dev/null',
  };
  const git = (...args: string[]) =>
    spawnSync('git', args, { cwd: path.join(dir, 'repo'), encoding: 'utf8', env });
  const write = (file: string, text: string) => {
    const full = path.join(dir, 'repo', file);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, text);
  };
  const leak = join('token = "ghp', '_', 'a1B2'.repeat(10), '"\n');

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'ot-hooks-'));
    execFileSync('git', ['init', '-q', '--bare', path.join(dir, 'remote.git')], { env });
    execFileSync('git', ['init', '-q', '-b', 'main', path.join(dir, 'repo')], { env });
    cpSync(path.join(ROOT, '.githooks'), path.join(dir, 'repo/.githooks'), { recursive: true });
    for (const hook of ['pre-commit', 'pre-push']) {
      chmodSync(path.join(dir, 'repo/.githooks', hook), 0o755);
    }
    mkdirSync(path.join(dir, 'repo/scripts'));
    cpSync(path.join(ROOT, 'scripts/check-secrets.mjs'), path.join(dir, 'repo/scripts/check-secrets.mjs'));
    git('config', 'core.hooksPath', '.githooks');
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.com');
    git('remote', 'add', 'origin', path.join(dir, 'remote.git'));
    write('.gitignore', '.env\napps/cloudflare/wrangler.toml\n');
    git('add', '.');
    expect(git('commit', '-m', 'init').status).toBe(0);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('stops a commit and names the place without printing the value', () => {
    write('my file.ts', `// ok\n${leak}`);
    git('add', '.');
    const res = git('commit', '-m', 'x');
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain('my file.ts:2  GitHub token');
    expect(res.stderr).not.toContain('a1B2');
  });

  it('stops private values that appear only in the local, ignored config', () => {
    write('apps/cloudflare/wrangler.toml', 'PUBLIC_BASE_URL = "https://car.myhome.net"\n');
    write('docs/notes.md', 'Deployed at car.myhome.net today\n');
    git('add', '.');
    expect(git('commit', '-m', 'x').stderr).toContain('docs/notes.md:1  value from your private config');
  });

  it('stops a force-added private file', () => {
    write('.env', 'PORT=3000\n');
    git('add', '-f', '.env');
    expect(git('commit', '-m', 'x').stderr).toContain('.env  environment file');
  });

  it('stops a push when a secret was committed without the hook, even if removed later', () => {
    expect(git('push', '-u', 'origin', 'main').status).toBe(0);
    write('a.ts', leak);
    git('add', '.');
    expect(git('commit', '--no-verify', '-m', 'add').status).toBe(0);
    write('a.ts', 'clean\n');
    expect(git('commit', '-am', 'remove').status).toBe(0);
    const res = git('push');
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain('a.ts:1  GitHub token');
  });

  it('stops a push when a commit message holds a secret', () => {
    write('b.ts', 'fine\n');
    git('add', '.');
    git('commit', '-m', leak);
    expect(git('push', 'origin', 'main').stderr).toContain('(author or commit message)');
  });

  it('allows clean work, including deleting a file that held a secret', () => {
    write('old.ts', leak);
    git('add', '.');
    git('commit', '--no-verify', '-m', 'old');
    git('rm', '-q', 'old.ts');
    expect(git('commit', '-m', 'delete').status).toBe(0);
  });
});
