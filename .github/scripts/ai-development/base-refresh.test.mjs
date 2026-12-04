import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cleanMergeTree, gitText, updatePullBranch } from './base-refresh.mjs';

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
  const latest = commit('main.txt', 'latest\n');
  const tree = cleanMergeTree(base, candidate, latest, cwd);
  assert.equal(git('show', tree + ':candidate.txt'), 'candidate');
  assert.equal(git('show', tree + ':main.txt'), 'latest');
  assert.equal(git('rev-parse', 'HEAD'), latest);

  const conflicting = commit('candidate.txt', 'conflict\n');
  assert.throws(
    () => cleanMergeTree(base, candidate, conflicting, cwd),
    /충돌/,
  );
  assert.throws(() => cleanMergeTree(latest, candidate, base, cwd), /이력/);
  assert.equal(git('rev-parse', 'HEAD'), conflicting);
});

function branchUpdateHarness(outcomes, headAfter) {
  const calls = [];
  let reads = 0;
  const gh = {
    async repo(path, options) {
      calls.push(options?.method ?? 'GET');
      if (options?.method === 'PUT') {
        const outcome = outcomes.shift();
        if (outcome instanceof Error) throw outcome;
        return outcome;
      }
      reads++;
      return { head: { sha: headAfter(reads) } };
    },
  };
  return { gh, calls };
}

function transportError() {
  const error = new Error(
    'GitHub PUT /update-branch 전송 실패 (UND_ERR_SOCKET)',
  );
  error.transport = true;
  return error;
}

const update = (gh) =>
  updatePullBranch({
    gh,
    path: '/pulls/7',
    previous: 'old',
    wait: async () => {},
    polls: 2,
  });

test('브랜치 갱신 응답이 끊겨도 이미 반영됐으면 다시 요청하지 않는다', async () => {
  const { gh, calls } = branchUpdateHarness([transportError()], () => 'new');
  assert.equal((await update(gh)).head.sha, 'new');
  assert.deepEqual(calls, ['PUT', 'GET']);
});

test('브랜치 갱신 응답이 끊기고 HEAD가 그대로면 같은 요청을 다시 보낸다', async () => {
  const { gh, calls } = branchUpdateHarness(
    [transportError(), undefined],
    (reads) => (reads > 3 ? 'new' : 'old'),
  );
  assert.equal((await update(gh)).head.sha, 'new');
  assert.equal(calls.filter((method) => method === 'PUT').length, 2);
});

test('브랜치 갱신 재시도가 모두 끊기면 반영 여부와 함께 중단한다', async () => {
  const { gh, calls } = branchUpdateHarness(
    [transportError(), transportError(), transportError()],
    () => 'old',
  );
  await assert.rejects(update(gh), /3회 보냈지만 반영을 확인하지 못했습니다/);
  assert.equal(calls.filter((method) => method === 'PUT').length, 3);
});

test('브랜치 갱신의 HTTP 거부는 재시도하지 않는다', async () => {
  const rejected = new Error('GitHub PUT /update-branch 실패 (HTTP 422)');
  rejected.status = 422;
  const { gh, calls } = branchUpdateHarness([rejected], () => 'old');
  await assert.rejects(update(gh), /HTTP 422/);
  assert.deepEqual(calls, ['PUT']);
});

test('재시도한 요청이 거부돼도 그 사이 HEAD가 바뀌었으면 결과를 사용한다', async () => {
  const conflict = new Error('GitHub PUT /update-branch 실패 (HTTP 422)');
  conflict.status = 422;
  const { gh } = branchUpdateHarness([transportError(), conflict], (reads) =>
    reads > 3 ? 'new' : 'old',
  );
  assert.equal((await update(gh)).head.sha, 'new');
});
