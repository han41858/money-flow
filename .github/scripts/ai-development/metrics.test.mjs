import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cohortIncludes,
  failureCategory,
  failureCause,
  manualResume,
  renderSummary,
  runTrigger,
  summarizeHistory,
} from './metrics.mjs';
import { appendProgress } from './progress.mjs';

test('중단 기록을 사람 판단·일시 오류·검증 실패·한도 소진으로 나눈다', () => {
  const stop = (status, code, extra = {}) =>
    failureCategory({ status, code, message: '', ...extra });
  assert.equal(stop('needs_human', 'model_needs_human'), 'human');
  assert.equal(stop('needs_human', 'review_verification_needed'), 'human');
  assert.equal(stop('failed', 'codex_development_timeout'), 'transient');
  assert.equal(stop('failed', 'review_api_thinking'), 'transient');
  assert.equal(
    stop('failed', 'run_error', { cause: 'github_transport' }),
    'transient',
  );
  assert.equal(stop('needs_human', 'validation_failed'), 'validation');
  assert.equal(stop('ci_failed', 'ci_failed'), 'validation');
  assert.equal(stop('needs_human', 'codex_request_limit'), 'budget');
  assert.equal(stop('needs_human', 'development_time_limit'), 'budget');
  // Entries saved before `cause` existed are classified by their message.
  assert.equal(
    stop('failed', 'run_error', {
      message:
        'GitHub PUT /repos/o/r/pulls/1/update-branch 전송 실패 (UND_ERR_SOCKET)',
    }),
    'transient',
  );
  assert.equal(
    stop('needs_human', 'run_error', {
      message: 'dev가 바뀌었습니다. 최신 기준에서 검토가 필요합니다.',
    }),
    'transient',
  );
  assert.equal(
    stop('needs_human', 'run_error', {
      message: '자동 리뷰 보완 한도에 도달했습니다. PR을 확인하세요.',
    }),
    'validation',
  );
  assert.equal(
    stop('needs_human', 'run_error', { message: '모델 설명' }),
    'human',
  );
  assert.equal(stop('failed', 'run_error', { message: '알 수 없음' }), 'other');
  assert.equal(stop('waiting_ci', 'waiting_ci'), null);
  assert.equal(stop('waiting_dependency', 'waiting_dependency'), null);
});

test('실행기가 아는 중단 원인과 실행 시작 방식을 기록용 값으로 만든다', () => {
  const transport = new Error('GitHub PUT /x 전송 실패 (UND_ERR_SOCKET)');
  transport.transport = true;
  assert.equal(failureCause(transport, transport.message), 'github_transport');
  assert.equal(
    failureCause(new Error(), 'dev가 바뀌었습니다.', true),
    'base_changed',
  );
  assert.equal(
    failureCause(new Error(), 'Claude API HTTP 400. (리뷰 요청 3회차)'),
    'provider_error',
  );
  assert.equal(failureCause(new Error(), '기타'), undefined);
  assert.deepEqual(
    runTrigger(
      'workflow_dispatch',
      { sender: { login: 'owner', type: 'User' }, inputs: { phase: 'review' } },
      'resume-review',
    ),
    { event: 'workflow_dispatch', actor: 'human', phase: 'review', attempt: 1 },
  );
  assert.deepEqual(
    runTrigger(
      'issues',
      { sender: { login: 'owner', type: 'User' } },
      'develop',
      { attempt: 2, triggeringActor: 'maintainer' },
    ),
    {
      event: 'issues',
      actor: 'human',
      phase: 'develop',
      attempt: 2,
      triggeredBy: 'human',
    },
  );
  assert.deepEqual(
    runTrigger(
      'workflow_dispatch',
      { sender: { login: 'github-actions[bot]', type: 'Bot' }, inputs: {} },
      'develop',
    ),
    { event: 'workflow_dispatch', actor: 'bot', phase: 'develop', attempt: 1 },
  );
});

test('진행 기록에 실행 시작 방식과 중단 원인을 저장한다', () => {
  const history = { runs: [] };
  const state = {
    status: 'failed',
    code: 'run_error',
    updatedAt: '2026-12-02T00:00:00.000Z',
  };
  appendProgress(
    history,
    {
      id: 1,
      attempt: 1,
      trigger: { event: 'issues', actor: 'human', phase: 'develop' },
    },
    state,
    '전송 실패',
    true,
    undefined,
    'github_transport',
  );
  assert.deepEqual(history.runs[0].trigger, {
    event: 'issues',
    actor: 'human',
    phase: 'develop',
  });
  assert.equal(history.runs[0].entries[0].cause, 'github_transport');
  appendProgress(history, { id: 2, attempt: 1 }, state, '다른 실패', true);
  assert.equal(Object.hasOwn(history.runs[1].entries[0], 'cause'), false);
});

const entry = (status, code, message, at) => ({ status, code, message, at });

test('이슈별 첫 실행 결과·수동 재개·검사 보완·소요 시간을 집계한다', async () => {
  const history = {
    runs: [
      {
        id: 10,
        attempt: 1,
        trigger: { event: 'issues', actor: 'human' },
        entries: [
          entry(
            'developing',
            'developing',
            '격리 검증 환경을 준비합니다.',
            '2026-12-02T00:00:00Z',
          ),
          entry(
            'developing',
            'developing',
            '격리 검사 test:e2e 실패를 Codex가 보완합니다 (1/2회).',
            '2026-12-02T00:05:00Z',
          ),
          entry(
            'failed',
            'run_error',
            'GitHub PUT /x 전송 실패 (UND_ERR_SOCKET)',
            '2026-12-02T00:10:00Z',
          ),
        ],
      },
      // A run saved before triggers were recorded is resolved through Actions.
      {
        id: 11,
        attempt: 1,
        entries: [
          entry(
            'waiting_ci',
            'waiting_ci',
            '리뷰 통과',
            '2026-12-02T00:20:00Z',
          ),
        ],
      },
      {
        id: 12,
        attempt: 1,
        trigger: { event: 'workflow_run', actor: 'human' },
        entries: [
          entry('completed', 'completed', '완료', '2026-12-02T00:30:00Z'),
        ],
      },
    ],
  };
  const summary = await summarizeHistory(history, async ({ id }) =>
    id === 11 ? { event: 'workflow_dispatch', actor: 'human' } : undefined,
  );
  assert.equal(summary.firstResult, 'failed:run_error');
  assert.equal(summary.manualResumes, 1);
  assert.deepEqual(summary.repairs, { 'test:e2e': 1 });
  assert.equal(summary.stops.transient, 1);
  assert.equal(summary.minutes, 30);
  assert.equal(summary.completed, true);
  assert.equal(summary.unattended, false);
  assert.match(
    renderSummary([{ issue: 7, summary }]),
    /완료 1\/1, 무개입 완료 0\/1, 수동 재개 1회/,
  );
});

test('중단 없이 끝난 이슈만 무개입 완료로 센다', async () => {
  const summary = await summarizeHistory({
    runs: [
      {
        id: 1,
        attempt: 1,
        trigger: { event: 'issues', actor: 'human' },
        entries: [
          entry(
            'waiting_ci',
            'waiting_ci',
            '리뷰 통과',
            '2026-12-02T00:00:00Z',
          ),
        ],
      },
      {
        id: 2,
        attempt: 1,
        trigger: { event: 'workflow_run', actor: 'human' },
        entries: [
          entry('completed', 'completed', '완료', '2026-12-02T00:08:00Z'),
        ],
      },
    ],
  });
  assert.equal(summary.firstResult, 'passed');
  assert.equal(summary.unattended, true);
});

const completedRun = (id, trigger, attempt = 1) => ({
  id,
  attempt,
  ...(trigger && { trigger }),
  entries: [entry('completed', 'completed', '완료', '2026-12-02T00:10:00Z')],
});
const reviewedRun = (id, trigger) => ({
  id,
  attempt: 1,
  trigger,
  entries: [
    entry('waiting_ci', 'waiting_ci', '리뷰 통과', '2026-12-02T00:00:00Z'),
  ],
});

test('실행 시작 방식을 확인하지 못하면 무개입 완료 대신 확인 불가로 표시한다', async () => {
  const summary = await summarizeHistory(
    {
      runs: [
        reviewedRun(1, { event: 'issues', actor: 'human', attempt: 1 }),
        completedRun(2),
      ],
    },
    async () => null,
  );
  assert.equal(summary.completed, true);
  assert.equal(summary.unknownTriggers, 1);
  assert.equal(summary.unattended, null);
  const table = renderSummary([{ issue: 9, summary }]);
  assert.match(table, /\| 확인 불가 \|/);
  assert.match(table, /무개입 완료 0\/1 \(확인 불가 1\)/);
});

test('원래 이벤트를 유지한 재실행도 사람이 요청했으면 수동 재개로 센다', async () => {
  const issueTrigger = { event: 'issues', actor: 'human', attempt: 1 };
  const rerun = await summarizeHistory({
    runs: [
      reviewedRun(1, issueTrigger),
      completedRun(
        1,
        { event: 'issues', actor: 'human', attempt: 2, triggeredBy: 'human' },
        2,
      ),
    ],
  });
  assert.equal(rerun.manualResumes, 1);
  assert.equal(rerun.unattended, false);

  // Attempts requested by automation are not manual resumes.
  const automatic = await summarizeHistory({
    runs: [
      reviewedRun(1, issueTrigger),
      completedRun(
        1,
        { event: 'issues', actor: 'human', attempt: 2, triggeredBy: 'bot' },
        2,
      ),
    ],
  });
  assert.equal(automatic.manualResumes, 0);
  assert.equal(automatic.unattended, true);

  // An older record of a re-run is resolved per attempt; without the
  // requester it stays undetermined.
  const lookups = [];
  const legacy = await summarizeHistory(
    { runs: [reviewedRun(1, issueTrigger), completedRun(1, undefined, 2)] },
    async (run) => {
      lookups.push([run.id, run.attempt]);
      return { event: 'issues', actor: 'human', attempt: 2 };
    },
  );
  assert.deepEqual(lookups, [[1, 2]]);
  assert.equal(legacy.unattended, null);
});

test('사용자의 개발 라벨 재승인과 설치 실패를 실행 시도당 한 번 집계한다', async () => {
  const history = { runs: [] };
  const trigger = { event: 'issues', actor: 'human', phase: 'develop' };
  const first = { id: 41, attempt: 1, trigger };
  const restart = { id: 42, attempt: 1, trigger };
  const failed = {
    status: 'failed',
    code: 'initialization_failed',
    updatedAt: '2026-12-03T00:00:00.000Z',
  };
  appendProgress(history, first, failed, '의존성 설치 실패', true);
  appendProgress(history, first, failed, '의존성 설치 실패', true);
  const completed = {
    status: 'completed',
    code: 'completed',
    updatedAt: '2026-12-03T00:01:00.000Z',
  };
  appendProgress(history, restart, completed, '완료', true);
  const result = await summarizeHistory(history, async () =>
    assert.fail('기록된 트리거를 다시 조회하지 않습니다.'),
  );
  assert.equal(result.runs, 2);
  assert.equal(result.manualResumes, 1);
  assert.equal(result.stops.initialization, 1);
  assert.equal(result.unattended, false);
  assert.equal(manualResume(first, trigger, 0), false);
  assert.equal(manualResume(restart, { ...trigger, actor: 'bot' }, 1), false);
  assert.equal(
    manualResume(restart, { event: 'issues', actor: 'human' }, 1),
    null,
  );
});

test('초기화 도중의 GitHub 전송 오류는 일시 오류로 셈한다', () => {
  assert.equal(
    failureCategory({
      status: 'failed',
      code: 'initialization_failed',
      cause: 'github_transport',
    }),
    'transient',
  );
});

test('종료일 집계는 기간 전에 생성됐어도 기간 안에 완료된 이슈를 포함한다', () => {
  const cutoff = '2026-12-01T00:00:00Z';
  const issue = {
    created_at: '2026-11-01T00:00:00Z',
    closed_at: cutoff,
    state: 'closed',
    state_reason: 'completed',
  };
  assert.equal(cohortIncludes(issue, cutoff, true), true);
  assert.equal(cohortIncludes(issue, cutoff, false), false);
  assert.equal(
    cohortIncludes({ ...issue, state: 'open' }, cutoff, true),
    false,
  );
  assert.equal(
    cohortIncludes({ ...issue, state_reason: 'not_planned' }, cutoff, true),
    false,
  );
  assert.equal(
    cohortIncludes({ ...issue, closed_at: null }, cutoff, true),
    false,
  );
  assert.equal(
    cohortIncludes({ ...issue, closed_at: issue.created_at }, cutoff, true),
    false,
  );
  assert.equal(
    cohortIncludes({ ...issue, pull_request: {} }, cutoff, true),
    false,
  );
});
