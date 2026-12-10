import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ciIssue,
  cleanupBranch,
  createCompletion,
  isTrackedMainMerge,
  readyToComplete,
  runMergeTurn,
} from './completion.mjs';
import {
  canResumeDependency,
  dependencyRetry,
  dependencyReferences,
  dependencyScan,
  dispatchReadyDependencies,
  pendingDependencies,
} from './dependencies.mjs';
import {
  canResumeReview,
  fingerprint,
  issueMarker,
  repository,
} from './github.mjs';

const head = 'a'.repeat(40);
const base = 'b'.repeat(40);
const branch = 'ai/issue-10';
const pull = {
  merged: true,
  base: { ref: 'main', repo: { full_name: repository } },
  head: { ref: branch, sha: head, repo: { full_name: repository } },
};

test('병합한 동일 HEAD의 브랜치만 원격 HEAD 조건을 전달해 삭제한다', async () => {
  const state = { issue: 10, head };
  const gh = {
    repo: async () => ({ delete_branch_on_merge: true }),
    ref: async () => head,
    pages: async () => [],
  };
  let deletes = 0;
  assert.match(
    await cleanupBranch(gh, pull, state, (name, expected) => {
      assert.equal(name, branch);
      assert.equal(expected, head);
      deletes++;
    }),
    /정리했습니다/,
  );
  assert.equal(deletes, 1);
  const remove = () =>
    assert.fail('보호 조건을 통과하지 못했으므로 삭제하면 안 됩니다.');
  assert.match(
    await cleanupBranch({ ...gh, ref: async () => base }, pull, state, remove),
    /새 커밋/,
  );
  assert.match(
    await cleanupBranch({ ...gh, ref: async () => null }, pull, state, remove),
    /이미/,
  );
  assert.match(
    await cleanupBranch(
      {
        ...gh,
        pages: async (query) => (query.includes('head=') ? [pull] : []),
      },
      pull,
      state,
      remove,
    ),
    /열린 PR/,
  );
  assert.match(
    await cleanupBranch(
      { ...gh, repo: async () => ({ delete_branch_on_merge: false }) },
      pull,
      state,
      remove,
    ),
    /꺼져/,
  );
  assert.match(
    await cleanupBranch(
      gh,
      { ...pull, head: { ...pull.head, ref: 'main' } },
      state,
      remove,
    ),
    /일치하지/,
  );
});

test('선행 이슈 재개에서 main 갱신만 제한적으로 다시 시도한다', () => {
  const waitingState = {};
  const retry = { status: 'waiting_dependency', code: 'dependency_dev_moved' };
  const blocked = { status: 'needs_human', code: 'dependency_blocked' };
  assert.deepEqual(dependencyRetry(waitingState, true), retry);
  assert.deepEqual(dependencyRetry(waitingState, true), retry);
  assert.equal(waitingState.dependencyRetries, 2);
  assert.deepEqual(dependencyRetry(waitingState, true), blocked);
  assert.deepEqual(dependencyRetry({}, false), blocked);
});

const issue = {
  number: 10,
  title: '후속 작업',
  body: '선행 이슈: #3\n선행 이슈: #3',
  state: 'open',
  labels: [{ name: 'ai:develop' }],
};
const approval = { id: 19, event: 'labeled', actor: { login: 'maintainer' } };
const waiting = {
  status: 'waiting_dependency',
  issueHash: fingerprint(issue),
  approval: approval.id,
};

test('외부 종료와 자동 완료에서 후속 검사를 시작한다', () => {
  const event = { repository: { full_name: repository } };
  assert.deepEqual(dependencyScan('workflow_run', event, { completed: '3' }), {
    completed: 3,
  });
  assert.deepEqual(
    dependencyScan(
      'issues',
      {
        ...event,
        action: 'closed',
        issue: { number: 3, state_reason: 'completed' },
      },
      {},
    ),
    { completed: 3 },
  );
  assert.deepEqual(dependencyScan('schedule', event, {}), {});
  assert.deepEqual(
    dependencyScan(
      'issues',
      { ...event, action: 'labeled' },
      { waiting: '10' },
    ),
    { waiting: 10 },
  );
  assert.equal(
    dependencyScan(
      'issues',
      {
        ...event,
        action: 'closed',
        issue: { number: 3, state_reason: 'not_planned' },
      },
      {},
    ),
    null,
  );
  assert.equal(
    dependencyScan(
      'pull_request',
      {
        ...event,
        action: 'closed',
        pull_request: { merged: true, base: { ref: 'main' } },
      },
      {},
    ),
    null,
  );
  assert.equal(
    dependencyScan(
      'schedule',
      { repository: { full_name: 'another/repo' } },
      {},
    ),
    null,
  );
});

test('선행 이슈와 PR은 각각 한 줄로 선언하고 중복은 한 번만 확인한다', () => {
  assert.deepEqual(
    dependencyReferences({
      ...issue,
      body: issue.body + '\n선행 PR: #8\n선행 PR: #8',
    }),
    [
      { kind: '이슈', number: 3 },
      { kind: 'PR', number: 8 },
    ],
  );
  for (const body of [
    '선행 이슈: #10',
    '선행 PR: #10',
    '선행 pr: #8',
    '선행 Pr: #8',
    '선행PR: #8',
    '선행  PR: #8',
    '선행 PR #8',
    '선행 PR: 8',
    '선행 PR: #0',
    '선행 PR: #9007199254740992',
    '선행 PR: another/repo#8',
    '선행 PR: #8, #9',
  ]) {
    assert.throws(() => dependencyReferences({ ...issue, body }), /형식/);
  }
});

const manualPullIssue = { ...issue, body: '선행 PR: #8' };
const mergedManualPull = {
  merged: true,
  base: { ref: 'main', repo: { full_name: repository } },
  merge_commit_sha: head,
};

test('선행 이슈는 완료 상태와 같은 저장소 main 병합 커밋을 모두 확인한다', async () => {
  const gh = {
    repo: async (path) =>
      path === '/issues/3'
        ? { state: 'closed', state_reason: 'completed' }
        : { merge_base_commit: { sha: head } },
    call: async () => ({
      data: {
        repository: {
          issue: {
            closedByPullRequestsReferences: {
              nodes: [
                {
                  merged: true,
                  baseRefName: 'main',
                  repository: { nameWithOwner: repository },
                  mergeCommit: { oid: head },
                },
              ],
            },
          },
        },
      },
    }),
  };
  assert.deepEqual(await pendingDependencies(gh, issue), []);
  assert.deepEqual(
    await pendingDependencies(
      {
        ...gh,
        repo: async (path) =>
          path === '/issues/4' ? { state: 'open' } : gh.repo(path),
      },
      { ...issue, body: issue.body + '\n선행 이슈: #4' },
    ),
    [{ kind: '이슈', number: 4 }],
  );
  assert.deepEqual(
    await pendingDependencies(
      {
        ...gh,
        repo: async (path) =>
          path === '/issues/3'
            ? { state: 'closed', state_reason: 'completed' }
            : { merge_base_commit: { sha: base } },
      },
      issue,
    ),
    [{ kind: '이슈', number: 3 }],
  );
  assert.deepEqual(
    await pendingDependencies(
      {
        ...gh,
        repo: async () => ({ state: 'closed', state_reason: 'not_planned' }),
      },
      issue,
    ),
    [{ kind: '이슈', number: 3 }],
  );
});

test('수동 선행 PR은 현재 main에 병합이 포함돼야 한다', async () => {
  const gh = {
    repo: async (path) => {
      assert.equal(path, '/pulls/8');
      return mergedManualPull;
    },
  };
  const pending = [{ kind: 'PR', number: 8 }];
  for (const pull of [
    { ...mergedManualPull, merged: false },
    {
      ...mergedManualPull,
      base: { ...mergedManualPull.base, ref: 'unrelated' },
    },
    {
      ...mergedManualPull,
      base: { ref: 'main', repo: { full_name: 'another/repo' } },
    },
    { ...mergedManualPull, merge_commit_sha: null },
  ]) {
    assert.deepEqual(
      await pendingDependencies(
        {
          repo: async (path) => {
            assert.equal(path, '/pulls/8');
            return pull;
          },
        },
        manualPullIssue,
      ),
      pending,
    );
  }

  for (const mergeBase of [head, base]) {
    assert.deepEqual(
      await pendingDependencies(
        {
          repo: async (path) => {
            if (path === '/pulls/8') return gh.repo(path);
            assert.equal(path, `/compare/${head}...main`);
            return { merge_base_commit: { sha: mergeBase } };
          },
        },
        manualPullIssue,
      ),
      mergeBase === head ? [] : pending,
    );
  }

  const notFound = Object.assign(new Error('Not found'), { status: 404 });
  await assert.rejects(
    pendingDependencies(
      {
        repo: async () => {
          throw notFound;
        },
      },
      manualPullIssue,
    ),
    /선행 PR #8을 찾을 수 없습니다/,
  );
  assert.deepEqual(
    await pendingDependencies(
      {
        repo: async (path) => {
          if (path === '/pulls/8') return gh.repo(path);
          throw notFound;
        },
      },
      manualPullIssue,
    ),
    pending,
  );
});

test('후속 재개는 원래 승인과 범위가 유지된 대기 이슈에만 dispatch한다', async () => {
  assert(canResumeDependency(waiting, issue, approval));
  assert(
    !canResumeDependency(
      { ...waiting, status: 'needs_human' },
      issue,
      approval,
    ),
  );
  assert(!canResumeDependency(waiting, { ...issue, body: '' }, approval));
  assert(!canResumeDependency(waiting, issue, { ...approval, id: 20 }));
  const calls = [];
  let currentState = waiting;
  const gh = {
    pages: async () => [
      issue,
      {
        ...issue,
        number: 11,
        labels: [{ name: 'ai:develop' }, { name: 'ai:stop' }],
      },
    ],
    state: async () => currentState,
    approval: async () => approval,
    assertMaintainer: async (login) => assert.equal(login, 'maintainer'),
    repo: async (path, request) => {
      if (path.startsWith('/actions/')) calls.push(request.data);
      if (path === '/issues/3')
        return { state: 'closed', state_reason: 'completed' };
      return { merge_base_commit: { sha: head } };
    },
    call: async () => ({
      data: {
        repository: {
          issue: {
            closedByPullRequestsReferences: {
              nodes: [
                {
                  merged: true,
                  baseRefName: 'main',
                  repository: { nameWithOwner: repository },
                  mergeCommit: { oid: head },
                },
              ],
            },
          },
        },
      },
    }),
  };
  await dispatchReadyDependencies(gh, { completed: 4 });
  assert.deepEqual(calls, []);
  await dispatchReadyDependencies(gh, { completed: 3 });
  currentState = { ...waiting, status: 'developing' };
  await dispatchReadyDependencies(gh);
  assert.deepEqual(calls, [
    { ref: 'main', inputs: { issue: '10', phase: 'dependency' } },
  ]);
});

test('수동 PR 병합 이벤트는 선행 조건을 모두 충족한 경우에만 재개한다', async () => {
  let currentIssue = { ...issue, body: issue.body + '\n선행 PR: #8' };
  let currentState = { ...waiting, issueHash: fingerprint(currentIssue) };
  let dependencyClosed = false;
  let manualPullMerged = false;
  const dispatches = [];
  const gh = {
    pages: async () => [currentIssue],
    state: async () => currentState,
    approval: async () => approval,
    assertMaintainer: async (login) => assert.equal(login, 'maintainer'),
    repo: async (path, request) => {
      if (path === '/issues/3')
        return {
          state: dependencyClosed ? 'closed' : 'open',
          state_reason: dependencyClosed ? 'completed' : null,
        };
      if (path === '/pulls/8')
        return { ...mergedManualPull, merged: manualPullMerged };
      if (path === `/compare/${head}...main`)
        return { merge_base_commit: { sha: head } };
      assert.equal(path, '/actions/workflows/ai-development.yml/dispatches');
      dispatches.push(request.data);
    },
    call: async () => ({
      data: {
        repository: {
          issue: {
            closedByPullRequestsReferences: {
              nodes: [
                {
                  merged: true,
                  baseRefName: 'main',
                  repository: { nameWithOwner: repository },
                  mergeCommit: { oid: head },
                },
              ],
            },
          },
        },
      },
    }),
  };
  await dispatchReadyDependencies(gh);
  dependencyClosed = true;
  await dispatchReadyDependencies(gh, { completed: 3 });
  dependencyClosed = false;
  manualPullMerged = true;
  await dispatchReadyDependencies(gh);
  dependencyClosed = true;
  currentIssue = { ...currentIssue, labels: [] };
  await dispatchReadyDependencies(gh);
  assert.deepEqual(dispatches, []);

  currentIssue = { ...currentIssue, labels: issue.labels };
  await dispatchReadyDependencies(gh);
  currentState = { ...currentState, status: 'developing' };
  await dispatchReadyDependencies(gh);
  assert.deepEqual(dispatches, [
    { ref: 'main', inputs: { issue: '10', phase: 'dependency' } },
  ]);

  currentIssue = manualPullIssue;
  currentState = { ...waiting, issueHash: fingerprint(currentIssue) };
  await dispatchReadyDependencies(gh, { completed: 8 });
  assert.equal(dispatches.length, 1);
  await dispatchReadyDependencies(gh);
  assert.equal(dispatches.length, 2);
});

test('중단된 기존 PR의 새 HEAD는 전체 SHA를 지정해야만 리뷰 대상으로 인정한다', () => {
  const state = {
    status: 'needs_human',
    published: true,
    branch,
    pr: 20,
    head,
    base,
  };
  assert(canResumeReview(state, 10, base));
  assert(canResumeReview({ ...state, status: 'reviewing' }, 10, base));
  assert(
    !canResumeReview(
      { ...state, status: 'developing', published: false },
      10,
      base,
    ),
  );
  assert(!canResumeReview(state, 10));
  assert(!canResumeReview(state, 10, 'abc'));
  assert(!canResumeReview({ ...state, reviewedHead: base }, 10, base));
  assert(!canResumeReview({ ...state, status: 'completed' }, 10, base));
});

test('수동 병합은 추적 중인 PR과 main 병합 커밋을 대조한다', async () => {
  const state = { issue: 10, pr: 20, branch, head: base };
  const merged = {
    ...pull,
    number: 20,
    body: '<!-- money-flow-ai-issue:10 -->',
    base: { ref: 'main', repo: { full_name: repository } },
    merge_commit_sha: head,
  };
  const gh = { repo: async () => ({ merge_base_commit: { sha: head } }) };
  assert(await isTrackedMainMerge(gh, merged, state));
  assert(!(await isTrackedMainMerge(gh, { ...merged, merged: false }, state)));
  assert(
    !(await isTrackedMainMerge(
      { repo: async () => ({ merge_base_commit: { sha: base } }) },
      merged,
      state,
    )),
  );
  await assert.rejects(
    isTrackedMainMerge(gh, { ...merged, number: 21 }, state),
  );
});

test('CI 완료는 동일 PR에서 리뷰 승인된 HEAD만 재개한다', () => {
  const repository = 'han41858/money-flow';
  const run = {
    event: 'pull_request',
    head_branch: 'ai/issue-12',
    head_sha: 'a'.repeat(40),
    head_repository: { full_name: repository },
    pull_requests: [{ number: 26, base: { ref: 'main' } }],
  };
  const state = {
    status: 'waiting_ci',
    head: run.head_sha,
    reviewedHead: run.head_sha,
    branch: run.head_branch,
    pr: 26,
  };
  assert.equal(ciIssue(run), '12');
  assert.equal(readyToComplete(state, run), true);
  assert.equal(readyToComplete(state), true);
  assert.equal(readyToComplete({ ...state, status: 'reviewing' }, run), false);
  assert.equal(readyToComplete({ ...state, reviewedHead: null }, run), false);
  assert.equal(readyToComplete({ ...state, status: 'ci_failed' }, run), true);
  assert.equal(
    readyToComplete(state, { ...run, head_sha: 'b'.repeat(40) }),
    false,
  );
  assert.equal(readyToComplete({ ...state, pr: 999 }, run), false);
  assert.equal(
    readyToComplete(state, {
      ...run,
      status: 'completed',
      conclusion: 'cancelled',
    }),
    false,
  );
  assert.equal(
    ciIssue({ ...run, head_repository: { full_name: 'fork/money-flow' } }),
    undefined,
  );
  assert.equal(
    ciIssue({ ...run, head_branch: 'ai/issue-12-extra' }),
    undefined,
  );
  assert.equal(ciIssue({ ...run, event: 'push' }), undefined);
});

test('CI 실행 중에는 바로 반환하고 완료된 현재 시도의 verify만 확인한다', async () => {
  const state = {
    issue: 10,
    pr: 26,
    branch,
    head,
    reviewedHead: head,
    status: 'waiting_ci',
  };
  const reads = [];
  const actions = [];
  let settled = false;
  const run = {
    event: 'pull_request',
    head_branch: branch,
    head_sha: head,
    head_repository: { full_name: repository },
    id: 44,
    run_attempt: 2,
    conclusion: 'failure',
    html_url: 'https://github.com/check',
  };
  const gh = {
    assertProtection: async () => {},
    repo: async (path) => {
      reads.push(path);
      if (path === '/pulls/26')
        return {
          number: 26,
          base: { ref: 'main', repo: { full_name: repository } },
          head: { ref: branch, sha: head, repo: { full_name: repository } },
          body: issueMarker(10),
        };
      if (path.startsWith('/actions/workflows/ci.yml/runs?'))
        return {
          workflow_runs: [
            { ...run, status: settled ? 'completed' : 'in_progress' },
          ],
        };
      assert.equal(path, '/actions/runs/44/attempts/2/jobs?per_page=100');
      return { jobs: [{ name: 'verify', conclusion: 'failure' }] };
    },
    record: async (_, status) => actions.push(status),
  };
  const completion = createCompletion({
    gh,
    state,
    issueNumber: 10,
    guard: async () => {},
  });
  await completion.complete();
  assert.equal(reads.length, 2);
  assert.deepEqual(actions, []);
  settled = true;
  await assert.rejects(completion.complete(run), /필수 CI를 통과하지/);
  assert.deepEqual(actions, ['ci_failed']);
});

test('같은 PR의 새 실행으로 취소된 CI는 실패로 기록하지 않고 새 실행을 기다린다', async () => {
  const state = {
    issue: 10,
    pr: 26,
    branch,
    head,
    reviewedHead: head,
    status: 'waiting_ci',
  };
  const reads = [];
  const actions = [];
  const run = {
    event: 'pull_request',
    head_branch: branch,
    head_sha: head,
    head_repository: { full_name: repository },
    id: 45,
    run_attempt: 1,
    status: 'completed',
    conclusion: 'cancelled',
    html_url: 'https://github.com/check',
  };
  const completion = createCompletion({
    gh: {
      assertProtection: async () => {},
      repo: async (path) => {
        reads.push(path);
        if (path === '/pulls/26')
          return {
            number: 26,
            base: { ref: 'main', repo: { full_name: repository } },
            head: { ref: branch, sha: head, repo: { full_name: repository } },
            body: issueMarker(10),
          };
        assert.ok(path.startsWith('/actions/workflows/ci.yml/runs?'));
        return { workflow_runs: [run] };
      },
      record: async (_, status) => actions.push(status),
    },
    state,
    issueNumber: 10,
    guard: async () => {},
  });
  assert.equal(await completion.complete(run), undefined);
  assert.deepEqual(reads, []);
  assert.equal(await completion.complete(), undefined);
  assert.equal(reads.length, 2);
  assert.deepEqual(actions, []);
});

test('자동 완료는 main 머지와 완료 종료를 확인한 뒤에만 후속 검사에 번호를 전달한다', async () => {
  const state = {
    issue: 10,
    pr: 26,
    branch,
    head,
    reviewedHead: head,
    status: 'waiting_ci',
  };
  const statuses = [];
  let issue = { state: 'closed', state_reason: 'not_planned' };
  const completion = createCompletion({
    gh: {
      async repo(path) {
        if (path === '/pulls/26')
          return {
            ...pull,
            number: 26,
            merge_commit_sha: head,
            body: issueMarker(10),
          };
        if (path.startsWith('/compare/'))
          return { merge_base_commit: { sha: head } };
        if (path === '/issues/10') return issue;
        return { delete_branch_on_merge: false };
      },
      async record(_, status) {
        statuses.push(status);
      },
    },
    state,
    issueNumber: 10,
  });
  await assert.rejects(completion.complete(), /완료 사유/);
  assert.deepEqual(statuses, ['merged']);
  issue = { state: 'closed', state_reason: 'completed' };
  assert.equal(await completion.complete(), 10);
  assert.deepEqual(statuses, ['merged', 'merged', 'completed']);
});

test('병합 차례에서만 기준을 갱신하고 새 CI를 기다린 뒤 한 번 병합한다', async () => {
  const events = [];
  const stale = new Error('main changed');
  let refreshed = false;
  let ciReady = false;
  const completed = await runMergeTurn({
    staleBase: (error) => error === stale,
    async complete() {
      events.push(refreshed ? 'check new head' : 'check old base');
      if (!refreshed) throw stale;
      if (!ciReady) return;
      events.push('merge');
      return 181;
    },
    async refresh() {
      events.push('refresh and review');
      refreshed = true;
    },
    async wait() {
      events.push('wait for new CI');
      ciReady = true;
      return true;
    },
  });
  assert.equal(completed, 181);
  assert.deepEqual(events, [
    'check old base',
    'refresh and review',
    'check new head',
    'wait for new CI',
    'check new head',
    'merge',
  ]);
});

test('현재 기준을 그대로 사용하고 CI 시간 초과 시 차례를 넘긴다', async () => {
  let checks = 0;
  const result = await runMergeTurn({
    staleBase: () => false,
    async complete() {
      checks++;
    },
    refresh: () => assert.fail('현재 기준을 다시 갱신하면 안 됩니다.'),
    wait: async () => false,
  });
  assert.equal(result, undefined);
  assert.equal(checks, 1);
});

test('기준 갱신 횟수 한도와 일반 실패는 병합을 막는다', async () => {
  const stale = new Error('main changed');
  const conflict = new Error('merge conflict');
  let refreshes = 0;
  const attempt = (error) =>
    runMergeTurn({
      staleBase: (error) => error === stale,
      async complete() {
        throw error;
      },
      async refresh() {
        refreshes++;
      },
      wait: () =>
        assert.fail('충돌하거나 계속 오래된 PR은 CI를 기다리지 않습니다.'),
    });
  await assert.rejects(attempt(conflict), conflict);
  assert.equal(refreshes, 0);
  await assert.rejects(attempt(stale), stale);
  assert.equal(refreshes, 2);
});

test('병합 차례에 리뷰 보완이 예약되면 CI 대기 없이 차례를 반납한다', async () => {
  let checked = 0;
  await runMergeTurn({
    complete: async () => {
      checked++;
      throw new Error('main 변경');
    },
    staleBase: () => true,
    refresh: async () => false,
    wait: async () =>
      assert.fail('병합 차례에서 개발 작업을 기다리면 안 됩니다.'),
  });
  assert.equal(checked, 1);
});
