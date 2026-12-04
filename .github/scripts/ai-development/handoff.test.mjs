import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  repository,
  canRestartAfterHuman,
  canRestartUnpublished,
  fingerprint,
} from './github.mjs';
import {
  developmentHandoff,
  syncClosedIssue,
  verifiedPreflight,
} from './handoff.mjs';
import { appendProgress, renderProgress } from './progress.mjs';
import { confirmedProtectedPaths } from './workspace.mjs';

const sha = 'a'.repeat(40);
const issue = {
  number: 10,
  state: 'open',
  title: '후속 작업',
  body: '요구 사항',
  labels: [{ name: 'ai:develop' }],
};
const approval = { id: 7, event: 'labeled', actor: { login: 'owner' } };
const checkpoint = {
  status: 'needs_human',
  issue: 10,
  head: sha,
  base: sha,
  run: 22,
  issueHash: fingerprint(issue),
  approval: approval.id,
};

test('보호 경로는 추적 파일과 편집 정책을 대조하며 모델 설명과 분리한다', () => {
  const files = new Map(
    ['firestore.rules', 'pnpm-lock.yaml', 'src/app.ts'].map((path) => [
      path,
      '100644',
    ]),
  );
  const paths = confirmedProtectedPaths(
    [
      'firestore.rules',
      'pnpm-lock.yaml',
      'src/app.ts',
      'missing.json',
      'firestore.rules',
    ],
    files,
  );
  assert.deepEqual(paths, ['firestore.rules', 'pnpm-lock.yaml']);
  const error = developmentHandoff(
    { summary: '설정 추가가 필요합니다.' },
    paths,
    false,
  );
  assert.equal(error.code, 'protected_paths_required');
  assert.match(error.message, /firestore\.rules.*phase: restart/);
  const progress = { runs: [] };
  const state = { ...checkpoint, code: error.code };
  appendProgress(
    progress,
    { id: 22, attempt: 1 },
    state,
    error.message,
    true,
    error.explanation,
  );
  const output = renderProgress(progress, state, repository, '<!-- state:');
  assert.match(
    output,
    /중단된 Actions 실행[\s\S]*\*\*모델 설명\*\*\n\n설정 추가가 필요합니다\./,
  );
});

test('재개는 기존과 새 중단 코드 모두 정확한 실행 번호와 유지된 승인을 요구한다', () => {
  for (const code of [
    'run_error',
    'model_needs_human',
    'candidate_incomplete',
    'protected_paths_required',
    'codex_request_limit',
    'development_time_limit',
  ]) {
    const state = { ...checkpoint, code };
    assert(canRestartAfterHuman(state, issue, approval, '22'));
    assert(!canRestartAfterHuman(state, issue, approval, '23'));
    assert(!canRestartAfterHuman(state, issue, { ...approval, id: 8 }, '22'));
    assert(!canRestartAfterHuman({ ...state, pr: 23 }, issue, approval, '22'));
  }
  assert.match(
    verifiedPreflight,
    /실행기가 확인했습니다.*다시 확인하거나 사용자에게 요청하지 마세요/,
  );
});

test('UI 형식 오류를 수정한 본문에 새 관리 승인 이벤트가 있어야 재실행한다', () => {
  const state = {
    ...checkpoint,
    status: 'failed',
    code: 'ui_targets_invalid',
    attempts: 0,
  };
  const event = {
    action: 'labeled',
    sender: approval.actor,
    issue: { ...issue, body: '형식 수정' },
  };
  assert(canRestartUnpublished(state, event, { ...approval, id: 8 }));
  assert(!canRestartUnpublished(state, event, approval));
  assert(
    !canRestartUnpublished(state, { ...event, issue }, { ...approval, id: 8 }),
  );
  assert(
    !canRestartUnpublished({ ...state, published: true }, event, {
      ...approval,
      id: 8,
    }),
  );
  assert(
    !canRestartUnpublished({ ...state, code: 'run_error' }, event, {
      ...approval,
      id: 8,
    }),
  );
});

test('후보 미제출과 사람 판단 요청을 구분한다', () => {
  const missing = developmentHandoff(
    { candidateIncomplete: true, summary: '호출 한도' },
    [],
    false,
  );
  const human = developmentHandoff(
    { status: 'needs_human', summary: '저장 정책을 결정해 주세요.' },
    [],
    false,
  );
  assert.equal(missing.code, 'candidate_incomplete');
  assert.match(
    missing.message,
    /편집 후보가 제출되지 않았습니다.*phase: restart/,
  );
  assert.equal(human.code, 'model_needs_human');
});

test('수동 종료는 연결 PR의 main 병합을 확인하고 최신 기록을 한 번만 바꾼다', async () => {
  const records = [];
  let pull;
  let reopened = false;
  const notices = [];
  const gh = {
    async repo(path) {
      if (path === '/issues/10')
        return reopened
          ? issue
          : { ...issue, state: 'closed', state_reason: 'completed' };
      assert.equal(path, `/compare/${sha}...main`);
      return { merge_base_commit: { sha } };
    },
    async call() {
      return {
        data: {
          repository: {
            issue: {
              closedByPullRequestsReferences: { nodes: pull ? [pull] : [] },
            },
          },
        },
      };
    },
    async recordClosureNotice(number, unverified) {
      assert.equal(number, 10);
      notices.push(unverified);
    },
    async record(state, status, message, code) {
      records.push({ status, message, code });
      Object.assign(state, { status, code });
    },
  };
  const state = { ...checkpoint };
  await syncClosedIssue(gh, state, 10);
  await syncClosedIssue(gh, state, 10);
  pull = {
    number: 117,
    merged: true,
    baseRefName: 'unrelated',
    mergeCommit: { oid: sha },
    repository: { nameWithOwner: repository },
  };
  await syncClosedIssue(gh, state, 10);
  assert.deepEqual(state, checkpoint);
  reopened = true;
  await syncClosedIssue(gh, state, 10);
  assert.equal(notices.at(-1), false);
  assert.deepEqual(state, checkpoint);
  reopened = false;
  pull.baseRefName = 'main';
  await syncClosedIssue(gh, state, 10);
  await syncClosedIssue(gh, state, 10);
  assert.deepEqual(
    records.map(({ code }) => code),
    ['manual_completed'],
  );
  assert.match(records[0].message, /pull\/117/);
});

test('병합을 조회하는 동안 이슈가 다시 열리면 완료 댓글을 쓰지 않는다', async () => {
  let reopened = false;
  const gh = {
    async repo(path) {
      assert.equal(path, '/issues/10');
      return {
        ...issue,
        state: reopened ? 'open' : 'closed',
        state_reason: reopened ? 'reopened' : 'completed',
      };
    },
    async call() {
      reopened = true;
      return {
        data: {
          repository: {
            issue: { closedByPullRequestsReferences: { nodes: [] } },
          },
        },
      };
    },
    async record() {
      assert.fail('다시 열린 이슈의 완료 기록을 갱신했습니다.');
    },
  };
  await syncClosedIssue(gh, { ...checkpoint }, 10);
  assert(reopened);
});
