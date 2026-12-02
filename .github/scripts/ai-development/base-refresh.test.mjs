import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cleanMergeTree, gitText } from './base-refresh.mjs';

test('기준 갱신은 두 변경을 보존하고 충돌과 이력 재작성을 거부한다', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'mf-base-refresh-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => gitText(args, cwd);
  git('init', '-q');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  function commit(path, text) {
    writeFileSync(join(cwd, path), text);
    git('add', path);
    git('commit', '-qm', path);
    return git('rev-parse', 'HEAD');
  }

  const base = commit('candidate.txt', 'original\n');
  const candidate = commit('candidate.txt', 'candidate\n');
  git('checkout', '--detach', base);
  const latest = commit('dev.txt', 'latest\n');
  const tree = cleanMergeTree(base, candidate, latest, cwd);
  assert.equal(git('show', tree + ':candidate.txt'), 'candidate');
  assert.equal(git('show', tree + ':dev.txt'), 'latest');
  assert.equal(git('rev-parse', 'HEAD'), latest);

  const conflicting = commit('candidate.txt', 'conflict\n');
  assert.throws(
    () => cleanMergeTree(base, candidate, conflicting, cwd),
    /충돌/,
  );
  assert.throws(() => cleanMergeTree(latest, candidate, base, cwd), /이력/);
  assert.equal(git('rev-parse', 'HEAD'), conflicting);
});
