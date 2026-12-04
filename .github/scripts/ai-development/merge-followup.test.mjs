import assert from 'node:assert/strict';
import { test } from 'node:test';
import { repository } from './github.mjs';
import { mergedPullFromRun } from './merge-followup.mjs';

const head = 'a'.repeat(40);
const merge = 'b'.repeat(40);
const repo = { full_name: repository };
const run = {
  path: '.github/workflows/ai-merge-followup-request.yml',
  event: 'pull_request',
  conclusion: 'success',
  head_repository: repo,
  head_sha: head,
  head_branch: 'ai/issue-123',
  created_at: '2026-12-03T13:36:24Z',
  pull_requests: [],
};
const pull = {
  number: 456,
  head: { ref: run.head_branch, sha: head, repo },
  base: { ref: 'main', repo },
  state: 'closed',
  merged_at: '2026-12-03T13:36:20Z',
  merge_commit_sha: merge,
};

test('PR 목록이 없는 종료 실행을 정확한 커밋과 main 병합으로 확인한다', async () => {
  const gh = {
    async pages(path) {
      assert.equal(path, `/commits/${head}/pulls`);
      return [pull];
    },
    async repo(path) {
      assert.equal(path, `/compare/${merge}...main`);
      return { merge_base_commit: { sha: merge } };
    },
  };
  assert.equal(await mergedPullFromRun(gh, run), pull);
  assert.equal(
    await mergedPullFromRun({ ...gh, repo: async () => ({}) }, run),
    null,
  );
});

test('관련 없는 이벤트와 검증되지 않은 PR은 쓰기 단계에 전달하지 않는다', async () => {
  for (const changes of [
    { event: 'workflow_dispatch' },
    { conclusion: 'failure' },
    { path: '.github/workflows/other.yml' },
    { head_repository: { full_name: 'fork/money-flow' } },
    { head_sha: 'invalid' },
  ]) {
    const gh = { pages: () => assert.fail('unexpected lookup') };
    assert.equal(await mergedPullFromRun(gh, { ...run, ...changes }), null);
  }
  for (const changes of [
    { state: 'open' },
    { merged_at: null },
    { merged_at: '2026-12-04T00:00:00Z' },
    { base: { ...pull.base, ref: 'dev' } },
    { head: { ...pull.head, sha: merge } },
    { head: { ...pull.head, repo: { full_name: 'fork/money-flow' } } },
  ]) {
    const gh = {
      pages: async () => [{ ...pull, ...changes }],
      repo: () => assert.fail('unexpected merge verification'),
    };
    assert.equal(await mergedPullFromRun(gh, run), null);
  }
});
