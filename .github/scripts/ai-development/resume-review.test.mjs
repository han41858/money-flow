import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('expected_head 리뷰 재개는 깨끗한 체크아웃에서 포매터를 먼저 설치한다', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'mf-resume-review-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  cpSync('.github/scripts', join(cwd, '.github/scripts'), { recursive: true });
  cpSync('prettier.config.mjs', join(cwd, 'prettier.config.mjs'));
  writeFileSync(join(cwd, 'package.json'), '{"packageManager":"pnpm@11.25.0"}');
  writeFileSync(
    join(cwd, 'event.json'),
    JSON.stringify({
      repository: { full_name: 'han41858/money-flow' },
      sender: { login: 'owner' },
      inputs: { issue: '165', phase: 'review', expected_head: 'b'.repeat(40) },
    }),
  );
  writeFileSync(
    join(cwd, 'fixture.mjs'),
    `
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fingerprint, repository } from './.github/scripts/ai-development/github.mjs';
const base = 'a'.repeat(40);
const head = 'b'.repeat(40);
const branch = 'ai/issue-165';
const issue = { number: 165, state: 'open', title: '썸네일', body: '요구 사항', labels: [{ name: 'ai:develop' }] };
const pull = {
  number: 166, state: 'open', title: '썸네일', body: '<!-- money-flow-ai-issue:165 -->',
  base: { ref: 'main', repo: { full_name: repository } },
  head: { sha: head, ref: branch, repo: { full_name: repository } },
};
const state = {
  version: 1, issue: 165, status: 'needs_human', branch, published: true,
  pr: 166, base, head: 'c'.repeat(40), approval: 1,
  issueHash: fingerprint(issue), pullHash: fingerprint(pull),
};
const routes = {
  '/collaborators/owner/permission': { permission: 'admin' },
  '/issues/165/comments': [{
    user: { login: 'github-actions[bot]', type: 'Bot' },
    body: '<!-- money-flow-ai-state:' + Buffer.from(JSON.stringify(state)).toString('base64') + ' -->',
  }],
  '/issues/165': issue,
  '/issues/165/events': [{ id: 1, event: 'labeled', label: { name: 'ai:develop' } }],
  '/environments/ai-development': { deployment_branch_policy: { custom_branch_policies: true } },
  '/environments/ai-development/deployment-branch-policies': {
    total_count: 1, branch_policies: [{ name: 'main', type: 'branch' }],
  },
  '/rules/branches/main': [{ type: 'required_status_checks', parameters: {
    strict_required_status_checks_policy: true,
    required_status_checks: [{ context: 'verify', integration_id: 15368 }],
  }}],
  '/git/ref/heads/main': { object: { sha: base } },
  '/pulls/166': pull,
};
globalThis.fetch = async (url) => {
  const path = new URL(url).pathname.slice(('/repos/' + repository).length);
  return Object.hasOwn(routes, path) ? Response.json(routes[path]) : new Response(null, { status: 404 });
};
childProcess.execFileSync = (command, args) => {
  if (command === 'npx') {
    if (existsSync('node_modules')) throw new Error('fixture must start clean');
    mkdirSync('node_modules/prettier', { recursive: true });
    writeFileSync('node_modules/prettier/package.json', '{"type":"module","exports":"./index.js"}');
    writeFileSync('node_modules/prettier/index.js', 'export function format() {}');
    console.log('formatter installed');
    return '';
  }
  if (command !== 'git') throw new Error('unexpected command: ' + command);
  if (['fetch', 'merge-base', 'ls-tree'].includes(args[0])) return '';
  if (args[0] === 'diff') {
    console.log('candidate paths checked');
    return 'package.json' + String.fromCharCode(0);
  }
  throw new Error('unexpected git operation: ' + args[0]);
};
syncBuiltinESMExports();
`,
  );
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      './fixture.mjs',
      '.github/scripts/ai-development/run.mjs',
      'resume-review',
    ],
    {
      cwd,
      encoding: 'utf8',
      timeout: 10_000,
      env: {
        GITHUB_EVENT_PATH: 'event.json',
        GITHUB_EVENT_NAME: 'workflow_dispatch',
        GITHUB_REPOSITORY: 'han41858/money-flow',
        GITHUB_REF: 'refs/heads/main',
        GITHUB_SHA: 'a'.repeat(40),
        GITHUB_RUN_ID: '1',
      },
    },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stderr);
  assert.match(
    result.stdout,
    /formatter installed\ncandidate paths checked/,
    result.stderr,
  );
  assert.match(result.stderr, /자동 개발이 허용된 제품 변경만/);
});
