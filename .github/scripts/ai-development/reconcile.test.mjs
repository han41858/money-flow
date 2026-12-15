import assert from 'node:assert/strict';
import test from 'node:test';
import { createGitHub, fingerprint, repository } from './github.mjs';
import {
  mayDispatch,
  reconcile,
  recheckRecovery,
  recoveryStatus,
  relatedRun,
  runRecovery,
} from './reconcile.mjs';

const now = Date.parse('2026-12-15T00:00:00Z');
const head = 'a'.repeat(40);
const base = 'b'.repeat(40);
const issue = {
  number: 10,
  state: 'open',
  title: '요구 사항',
  body: '완료 기준',
  labels: [{ name: 'ai:develop:claude' }],
};
const pull = {
  number: 11,
  state: 'open',
  title: 'PR',
  body: '<!-- money-flow-ai-issue:10 -->',
  base: { ref: 'main', repo: { full_name: repository } },
  head: {
    ref: 'ai/issue-10',
    sha: head,
    repo: { full_name: repository },
  },
};
const state = {
  issue: 10,
  pr: 11,
  status: 'waiting_ci',
  branch: 'ai/issue-10',
  published: true,
  run: 9,
  base,
  head,
  reviewedHead: head,
  approval: 5,
  issueHash: fingerprint(issue),
  pullHash: fingerprint(pull),
  updatedAt: new Date(now - 3600000).toISOString(),
};
const ci = {
  id: 8,
  run_attempt: 2,
  status: 'completed',
  conclusion: 'success',
  event: 'pull_request',
  head_sha: head,
  head_branch: state.branch,
  head_repository: { full_name: repository },
  pull_requests: [{ number: 11, base: { ref: 'main' } }],
};

function fixture({
  currentPull = pull,
  currentCI = ci,
  checks = [{ name: '검증', conclusion: 'success' }],
  currentBase = base,
  currentHead = head,
  approval = { event: 'labeled', id: 5, actor: { login: 'owner' } },
  runs = [],
  currentState = state,
  currentIssue = issue,
} = {}) {
  const writes = [];
  const gh = {
    approval: async () => approval,
    assertMaintainer: async (login) => assert.equal(login, 'owner'),
    state: async () => currentState,
    pages: async () => [currentIssue],
    ref: async (ref) => (ref === 'main' ? currentBase : currentHead),
    repo: async (path, options) => {
      if (options) {
        writes.push({ path, ...options });
        return;
      }
      if (path === '/pulls/11') return currentPull;
      if (path.startsWith('/compare/'))
        return { merge_base_commit: { sha: currentPull.merge_commit_sha } };
      if (path.startsWith('/actions/workflows/ci.yml/runs?'))
        return { workflow_runs: [currentCI] };
      if (path.startsWith('/actions/workflows/ai-development.yml/runs?'))
        return { workflow_runs: runs, total_count: runs.length };
      if (path === '/actions/runs/8/attempts/2/jobs?per_page=100')
        return { jobs: checks };
      assert.fail(path);
    },
  };
  return { gh, writes };
}

test('현재 승인·HEAD·기준과 최신 필수 CI를 대조한 완료만 재요청한다', async () => {
  const { gh, writes } = fixture();
  assert.equal(await recoveryStatus(gh, issue, state), 'ready');
  await reconcile(gh, now);
  assert.deepEqual(writes, [
    {
      path: '/actions/workflows/ai-development.yml/dispatches',
      method: 'POST',
      data: {
        ref: 'main',
        inputs: {
          issue: '10',
          phase: 'reconcile',
          expected_run: '9',
          expected_head: head,
        },
      },
    },
  ]);
});

test('중단·사람 확인·CI 실패·완료·한도 초과 상태에서 자동 재요청하지 않는다', async () => {
  const { gh } = fixture();
  for (const status of [
    'needs_human',
    'failed',
    'ci_failed',
    'completed',
    'reviewing',
    'developing',
  ]) {
    assert.equal(await recoveryStatus(gh, issue, { ...state, status }), 'skip');
  }
  assert.equal(
    await recoveryStatus(gh, issue, { ...state, reconcileAttempts: 2 }),
    'skip',
  );
  assert.equal(
    await recoveryStatus(
      gh,
      { ...issue, labels: [...issue.labels, { name: 'ai:stop' }] },
      state,
    ),
    'skip',
  );
});

test('이슈 범위·승인 변경·기준 이동·수동 HEAD·CI 불일치·중복 필수 검사를 차단한다', async () => {
  for (const options of [
    { currentIssue: { ...issue, body: '새 요구' } },
    { approval: { event: 'unlabeled', id: 5 } },
    { currentBase: head },
    { currentHead: base },
    { currentCI: { ...ci, head_sha: base } },
    { currentCI: { ...ci, conclusion: 'failure' } },
    { checks: [{ name: '검증', conclusion: 'failure' }] },
    { checks: [] },
    { checks: Array(2).fill({ name: '검증', conclusion: 'success' }) },
  ]) {
    const { gh, writes } = fixture(options);
    await reconcile(gh, now);
    assert.deepEqual(writes, []);
  }
});

test('이미 머지된 동일 HEAD는 기준 이동과 무관하게 종료 단계만 재요청한다', async () => {
  const { gh } = fixture({
    currentPull: {
      ...pull,
      state: 'closed',
      merged: true,
      merge_commit_sha: 'c'.repeat(40),
    },
    currentBase: head,
  });
  assert.equal(
    await recoveryStatus(
      gh,
      { ...issue, state: 'closed', state_reason: 'completed' },
      { ...state, status: 'merged' },
    ),
    'ready',
  );
});

test('대기열에서 main이 바뀌면 수신 재검사에서 수동 재개 경로를 기록한다', async () => {
  const { gh, writes } = fixture();
  const records = [];
  gh.record = async (...args) => records.push(args);
  await reconcile(gh, now);
  assert.equal(writes.length, 1);

  gh.ref = async (ref) => (ref === 'main' ? 'c'.repeat(40) : head);
  assert.equal(await recheckRecovery(gh, issue, state), 'base_changed');
  assert.equal(records.length, 1);
  assert.equal(records[0][1], 'waiting_ci');
  assert.match(records[0][2], /`phase: complete`/);
  assert.deepEqual(records[0][4], { cause: 'base_changed' });

  await reconcile(gh, now);
  assert.equal(writes.length, 1);

  gh.ref = async () => 'c'.repeat(40);
  assert.equal(await recheckRecovery(gh, issue, state), 'skip');
  assert.equal(records.length, 1);
});

test('대조와 완료 사이에 main이 바뀌면 모델 호출 없이 중단 사유와 수동 재개 경로를 기록한다', async () => {
  let currentBase = base;
  const { gh, writes } = fixture();
  gh.ref = async (ref) => (ref === 'main' ? currentBase : head);
  const records = [];
  gh.record = async (...args) => records.push(args);
  await reconcile(gh, now);
  assert.equal(writes.length, 1);

  // main moves after the scheduled check but before the completion guard.
  currentBase = 'c'.repeat(40);
  class BaseMoved extends Error {}
  const recovering = { ...state, reconcileAttempts: 1 };
  const result = await runRecovery({
    gh,
    state: recovering,
    baseChanged: (error) => error instanceof BaseMoved,
    complete: async () => {
      if ((await gh.ref('main')) !== recovering.base) throw new BaseMoved();
      assert.fail('기준이 바뀐 PR을 병합하면 안 됩니다.');
    },
  });
  assert.deepEqual(result, { baseChanged: true });
  assert.equal(records.length, 1);
  const [recorded, status, message, code, options] = records[0];
  assert.equal(recorded, recovering);
  assert.equal(status, 'waiting_ci');
  assert.equal(code, state.code);
  assert.deepEqual(options, { cause: 'base_changed' });
  assert.match(message, /main이 변경/);
  assert.match(message, /모델 호출과 기준 갱신을 하지 않/);
  assert.match(message, /`phase: complete`/);
  assert.equal(writes.length, 1);

  // The next scheduled check skips the stale base and leaves the manual path.
  assert.equal(await recoveryStatus(gh, issue, recovering), 'base_changed');
  await reconcile(gh, now);
  assert.equal(writes.length, 1);
});

test('기준 변경이 아닌 완료 오류는 기록하지 않고 기존 중단 처리로 넘긴다', async () => {
  const records = [];
  await assert.rejects(
    runRecovery({
      gh: { record: async (...args) => records.push(args) },
      state: { ...state },
      baseChanged: () => false,
      complete: async () => {
        throw new Error('병합 실패');
      },
    }),
    /병합 실패/,
  );
  assert.deepEqual(records, []);
  assert.deepEqual(
    await runRecovery({
      gh: {},
      state,
      baseChanged: () => false,
      complete: async () => 10,
    }),
    { completed: 10 },
  );
});

test('같은 이슈의 진행 중·최근 실행과 누락 재요청 한도를 차단한다', () => {
  const run = {
    head_branch: 'main',
    head_repository: { full_name: repository },
    path: '.github/workflows/ai-development.yml',
    event: 'workflow_dispatch',
    display_title: 'AI 자동 개발 · 누락된 완료 처리 · 이슈 #10',
    status: 'completed',
    created_at: new Date(now - 600000).toISOString(),
  };
  const checkpoint = Date.parse(state.updatedAt);
  assert(relatedRun(run, 10));
  assert(!relatedRun(run, 1));
  assert(!relatedRun({ ...run, head_repository: {} }, 10));
  assert(
    relatedRun(
      {
        ...run,
        event: 'workflow_run',
        display_title: 'AI 자동 개발 · CI 후 완료 처리 · ai/issue-10',
      },
      10,
    ),
  );
  assert(!mayDispatch([{ ...run, status: 'queued' }], 10, now, checkpoint));
  assert(
    !mayDispatch(
      [{ ...run, created_at: new Date(now - 1000).toISOString() }],
      10,
      now,
      checkpoint,
    ),
  );
  assert(!mayDispatch([run, run], 10, now, checkpoint));
  assert(!mayDispatch([run], 10, now, checkpoint, 1));
  assert(mayDispatch([run], 10, now, checkpoint));
});

test('게시 토큰으로 저장소·브랜치·PR 권한을 확인하고 읽기 전용 토큰은 거절한다', async () => {
  const calls = [];
  const options = {
    token: 'runner',
    publishToken: 'publication',
    request: async (url, { method, headers }) => {
      calls.push({ method, authorization: headers.authorization });
      const path = new URL(url).pathname;
      if (path.endsWith('/branches/main'))
        return Response.json({ commit: { sha: base } });
      if (path.endsWith('/pulls')) return Response.json([]);
      return Response.json({
        full_name: repository,
        default_branch: 'main',
        permissions: { push: true },
      });
    },
  };
  await createGitHub(options).assertPublicationAccess();
  assert.deepEqual(
    calls,
    Array(3).fill({ method: 'GET', authorization: 'Bearer publication' }),
  );
  await assert.rejects(
    createGitHub({
      ...options,
      request: async () =>
        Response.json({
          full_name: repository,
          default_branch: 'main',
          permissions: { push: false },
        }),
    }).assertPublicationAccess(),
    /쓰기 권한/,
  );
  await assert.rejects(
    createGitHub({
      ...options,
      publishToken: undefined,
    }).assertPublicationAccess(),
    /AI_AUTOMATION_TOKEN/,
  );
});

test('실행 목록 조회 실패와 실제 게시 토큰의 HTTP 403에서 쓰지 않는다', async () => {
  const { gh, writes } = fixture();
  const original = gh.repo;
  gh.repo = async (path, options) => {
    if (path.startsWith('/actions/workflows/ai-development.yml/runs?'))
      return { workflow_runs: [], total_count: 1001 };
    return original(path, options);
  };
  await assert.rejects(reconcile(gh, now), /대조하지 못했습니다/);
  assert.deepEqual(writes, []);

  let attempts = 0;
  await assert.rejects(
    createGitHub({
      token: 'runner',
      publishToken: 'publication',
      request: async () => {
        attempts++;
        return new Response(null, { status: 403 });
      },
    }).assertPublicationAccess(),
    /HTTP 403/,
  );
  assert.equal(attempts, 1);
});
