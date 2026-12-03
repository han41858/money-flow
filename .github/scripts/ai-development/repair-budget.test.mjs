import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createModels } from './models.mjs';
import { createRepairBudget } from './repair-budget.mjs';
import { createFeedback } from './validation.mjs';

test('초기 후보가 검사 보완을 두 번 써도 리뷰를 반영하고 새 후보를 검사할 수 있다', () => {
  const budget = createRepairBudget(100, () => 0);
  for (let review = 0; review <= 2; review++) {
    if (review) budget.repairReview();
    assert.deepEqual(budget.repairValidation('typecheck'), {
      used: 1,
      limit: 4,
      stageUsed: 1,
      stageLimit: 2,
    });
    assert.deepEqual(budget.repairValidation('typecheck'), {
      used: 2,
      limit: 4,
      stageUsed: 2,
      stageLimit: 2,
    });
    assert.equal(budget.repairValidation('typecheck'), null);
  }
  assert.throws(() => budget.repairReview(), /리뷰 반영 한도/);
});

test('개발 API 요청 한도는 여러 후보에 적용되고 기존 시간 한도도 유지된다', () => {
  let now = 0;
  const budget = createRepairBudget(100, () => now);
  for (let i = 0; i < 36; i++) budget.beforeRequest('codex');
  assert.throws(() => budget.beforeRequest('codex'), /Codex 전체 요청 한도/);
  budget.beforeRequest('claude');
  now = 100;
  assert.throws(() => budget.beforeRequest('claude'), /전체 개발 시간 한도/);
});

test('같은 리뷰 지적은 검사 보완을 거쳐도 다시 반영하지 않는다', () => {
  const feedback = createFeedback();
  const findings = [{ path: 'src/feature.ts', line: 8, defect: '누락' }];
  assert.equal(feedback.reviewed(findings), true);
  feedback.failed({ stage: 'typecheck', diagnostics: '실패' });
  feedback.passed();
  assert.equal(feedback.reviewed(findings), false);
});

test('공급자 재시도도 개발 요청 한도를 적용받는다', async () => {
  const budget = createRepairBudget(100, () => 0);
  for (let i = 0; i < 35; i++) budget.beforeRequest('codex');
  let requests = 0;
  const models = createModels({
    keys: { codex: 'mock', claude: 'mock' },
    modelNames: { codex: 'mock', claude: 'mock' },
    beforeRequest: ({ agent }) => budget.beforeRequest(agent),
    sleep: async () => {},
    log: () => {},
    request: async () => {
      requests++;
      return Response.json({ error: { type: 'rate_limit' } }, { status: 429 });
    },
  });
  await assert.rejects(
    models.run({
      agent: 'codex',
      mode: 'development',
      instructions: 'test',
      context: '{}',
    }),
    /Codex 전체 요청 한도/,
  );
  assert.equal(requests, 1);
});

test('실측 최소 요청 수에 못 미치면 새 후보를 시작하지 않는다', () => {
  const budget = createRepairBudget(100, () => 0);
  for (let i = 0; i < 33; i++) budget.beforeRequest('codex');
  budget.startCandidate();
  budget.beforeRequest('codex');
  assert.throws(() => budget.startCandidate(), { code: 'codex_request_limit' });
});

test('Claude 개발 경로는 Claude 요청만 개발 한도에 포함한다', () => {
  const budget = createRepairBudget(100, () => 0, 'claude');
  for (let i = 0; i < 36; i++) budget.beforeRequest('claude');
  budget.beforeRequest('codex');
  assert.throws(() => budget.startCandidate(), {
    code: 'claude_request_limit',
  });
  assert.throws(() => budget.beforeRequest('claude'), {
    code: 'claude_request_limit',
  });
});

test('단계가 진행되면 보완을 이어가되 회귀와 전체 한도를 적용한다', () => {
  const budget = createRepairBudget(100, () => 0);
  assert.equal(budget.repairValidation('typecheck').used, 1);
  assert.equal(budget.repairValidation('test').used, 2);
  assert.equal(budget.repairValidation('test:e2e').used, 3);
  assert.equal(budget.repairValidation('typecheck').stageUsed, 2);
  assert.equal(budget.repairValidation('build'), null);
});
