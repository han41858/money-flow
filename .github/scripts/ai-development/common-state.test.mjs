import assert from 'node:assert/strict';
import test from 'node:test';
import { commonState } from './common-state.mjs';
import { createGitHub, readState } from './github.mjs';

const head = 'a'.repeat(40);
const base = 'b'.repeat(40);
const updatedAt = '2026-12-10T11:00:00.000Z';
const user = { login: 'github-actions[bot]', type: 'Bot' };
const marker = '<!-- money-flow-ai-state:';

function decode(body) {
  const line = body.split('\n').at(-1);
  return JSON.parse(
    Buffer.from(line.slice(marker.length, -4), 'base64').toString(),
  );
}

test('내부 상태를 공통 필드의 권장 상태와 단계로 기록한다', () => {
  const state = {
    version: 1,
    issue: 10,
    status: 'publishing',
    code: 'publishing',
    pr: 12,
    head,
    base,
    developer: 'claude',
    updatedAt,
  };
  const common = commonState(state, { runId: 24, attempt: 2 });
  assert.deepEqual(common, {
    version: 1,
    issue: 10,
    status: 'developing',
    runId: 24,
    attempt: 2,
    updatedAt,
    pullNumber: 12,
    base,
    head,
    phase: 'publication',
    developer: 'claude',
    reviewer: 'codex',
  });
  assert.equal(state.status, 'publishing');
  assert.equal(state.common, undefined);
});

test('중단·실패 상태에는 사유 코드를 기록하고 정해지지 않은 값은 생략한다', () => {
  const common = commonState(
    {
      issue: 10,
      status: 'ci_failed',
      code: 'ci_failed',
      updatedAt,
    },
    { runId: 24, attempt: 1 },
  );
  assert.equal(common.status, 'ci_failed');
  assert.equal(common.phase, 'ci');
  assert.equal(common.reasonCode, 'ci_failed');
  assert.equal(common.developer, 'codex');
  assert.equal(common.reviewer, 'claude');
  for (const key of ['pullNumber', 'base', 'head'])
    assert.equal(Object.hasOwn(common, key), false);
  assert.equal(
    commonState(
      { issue: 10, status: 'needs_human', code: 'Run Error', updatedAt },
      { runId: 24, attempt: 1 },
    ).reasonCode,
    'needs_human',
  );
});

test('필수 필드를 채울 수 없으면 공통 필드를 기록하지 않는다', () => {
  const state = { issue: 10, status: 'developing', updatedAt };
  const run = { runId: 24, attempt: 1 };
  assert.equal(commonState(state, { ...run, runId: 0 }), undefined);
  assert.equal(commonState(state, { ...run, attempt: undefined }), undefined);
  assert.equal(commonState({ ...state, status: 'unknown' }, run), undefined);
  assert.equal(commonState({ ...state, issue: '10' }, run), undefined);
  assert.equal(
    commonState({ ...state, updatedAt: '2026-12-10 11:00' }, run),
    undefined,
  );
});

test('진행 댓글 표식에 common을 함께 쓰고 내부 상태로는 읽지 않는다', async () => {
  const comments = [];
  const gh = createGitHub({
    token: 'mock',
    runId: 24,
    runAttempt: 2,
    request: async (url, { method, body }) => {
      if (method === 'GET') return Response.json(comments);
      assert.equal(method, 'POST');
      comments.push({ id: 1, user, body: JSON.parse(body).body });
      return Response.json({ id: 1 });
    },
  });
  const state = { version: 1, issue: 10, run: 24, pr: 12, head, base };
  await gh.record(state, 'waiting_ci', 'CI를 기다립니다.');

  const saved = decode(comments[0].body);
  assert.equal(saved.status, 'waiting_ci');
  assert.deepEqual(saved.common, {
    version: 1,
    issue: 10,
    status: 'waiting_ci',
    runId: 24,
    attempt: 2,
    updatedAt: saved.updatedAt,
    pullNumber: 12,
    base,
    head,
    phase: 'ci',
    developer: 'codex',
    reviewer: 'claude',
  });

  const restored = readState(comments, 10);
  assert.equal(Object.hasOwn(restored, 'common'), false);
  assert.equal(restored.status, 'waiting_ci');
  assert.equal(restored.pr, 12);
});

test('이슈 종료 안내만 갱신할 때는 기존 공통 필드를 보존한다', async () => {
  const comments = [];
  const request = async (url, { method, body }) => {
    if (method === 'GET') return Response.json(comments);
    const text = JSON.parse(body).body;
    if (method === 'POST') comments.push({ id: 1, user, body: text });
    else comments[0].body = text;
    return Response.json({ id: 1 });
  };
  const first = createGitHub({ token: 'mock', runId: 24, request });
  await first.record({ version: 1, issue: 10, run: 24 }, 'merged', '병합됨');
  const recorded = decode(comments[0].body).common;

  const later = createGitHub({ token: 'mock', runId: 30, request });
  await later.recordClosureNotice(10, true);
  const saved = decode(comments[0].body);
  assert.match(comments[0].body, /병합 확인 불가/);
  assert.deepEqual(saved.common, recorded);
  assert.equal(saved.common.runId, 24);
});
