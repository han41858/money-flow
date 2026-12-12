import assert from 'node:assert/strict';
import {
  config,
  developerCredit,
  developerForLabel,
  reviewAgent,
  uiSpecUnreadMessage,
} from './config.mjs';
import { test } from 'node:test';
import {
  assertPull,
  authorized,
  canRestartAfterHuman,
  canRestartUnpublished,
  canResumeReview,
  createGitHub,
  fingerprint,
  issueMarker,
  readState,
  safeText,
  selectCurrentCI,
} from './github.mjs';
import { createModels } from './models.mjs';
import { reviewFindingSections, validateReview } from './model-results.mjs';
import {
  appendProgress,
  progressHistory,
  renderProgress,
  workflowSummary,
} from './progress.mjs';
import { createFeedback, ValidationFailure } from './validation.mjs';
import { CorrectableEditError, resolveEdits } from './workspace.mjs';

test('승인 라벨에 따라 개발자와 리뷰어를 교차 배정한다', () => {
  const developer = developerForLabel('ai:develop:claude');
  assert.equal(developer, 'claude');
  assert.equal(reviewAgent({ developer }), 'codex');
  assert.match(developerCredit({ developer }), /Claude/);
  assert.equal(developerForLabel('ai:develop'), 'codex');
  assert.equal(reviewAgent({}), 'claude');
  assert.match(developerCredit({}), /Codex/);
  const label = { name: 'ai:develop:claude' };
  assert(authorized({ ...issue, labels: [label] }));
  assert(!authorized({ ...issue, labels: [...issue.labels, label] }));
  assert(!authorized({ ...issue, labels: [label, { name: 'ai:stop' }] }));
});

const issue = {
  title: 'Example',
  body: 'Example task',
  state: 'open',
  labels: [{ name: 'ai:develop' }],
};
const branch = 'ai/issue-10';
const head = 'a'.repeat(40);
const repo = { full_name: 'han41858/money-flow' };

test('이슈 범위와 중단 라벨을 확인한다', () => {
  assert(authorized(issue));
  assert(!authorized({ ...issue, state: 'closed' }));
  assert(!authorized({ ...issue, labels: [] }));
  assert(
    !authorized({ ...issue, labels: [...issue.labels, { name: 'ai:stop' }] }),
  );
  assert.notEqual(
    fingerprint(issue),
    fingerprint({ ...issue, body: 'new scope' }),
  );
});

test('일반 사용자가 남긴 상태 표식은 무시한다', () => {
  const state = { version: 1, issue: 10, status: 'waiting_ci' };
  const body = (value) =>
    '<!-- money-flow-ai-state:' +
    Buffer.from(JSON.stringify(value)).toString('base64') +
    ' -->';
  assert.deepEqual(
    readState(
      [
        {
          user: { login: 'github-actions[bot]', type: 'Bot' },
          body: body(state),
        },
        {
          user: { login: 'someone', type: 'User' },
          body: body({ ...state, status: 'completed' }),
        },
      ],
      10,
    ),
    state,
  );
  assert(
    !safeText('@someone [external](https://example.org)').includes('https://'),
  );
});

test('다른 저장소, 브랜치, HEAD 또는 이벤트의 CI는 사용하지 않는다', () => {
  const run = {
    event: 'pull_request',
    head_sha: head,
    head_branch: branch,
    head_repository: repo,
  };
  const state = { head, branch, pr: 15 };
  assert.equal(
    selectCurrentCI(
      [
        { ...run, head_sha: 'b'.repeat(40) },
        { ...run, head_branch: 'other' },
        { ...run, event: 'push' },
        { ...run, head_repository: { full_name: 'another/repo' } },
        { ...run, pull_requests: [{ number: 16, base: { ref: 'main' } }] },
        run,
      ],
      state,
    ),
    run,
  );
  const pull = {
    number: 15,
    body: issueMarker(10),
    base: { ref: 'main', repo },
    head: { ref: branch, repo, sha: head },
  };
  assert.doesNotThrow(() => assertPull(pull, { ...state, issue: 10 }));
  assert.throws(() =>
    assertPull(
      { ...pull, head: { ...pull.head, sha: 'b'.repeat(40) } },
      { ...state, issue: 10 },
    ),
  );
});

test('정확한 편집을 적용하고 보호 경로와 중복 원문을 거부한다', () => {
  const path = 'src/example.ts';
  const work = {
    files: new Map([[path, '100644']]),
    read: () => 'one two one',
  };
  assert.deepEqual(
    resolveEdits([{ path, before: 'two', after: 'three' }], work),
    [{ path, text: 'one three one' }],
  );
  assert.throws(() =>
    resolveEdits([{ path, before: 'one', after: 'three' }], work),
  );
  assert.deepEqual(
    resolveEdits(
      [{ path: 'tests/firestoreRules.mjs', before: null, after: 'test();' }],
      work,
    ),
    [{ path: 'tests/firestoreRules.mjs', text: 'test();' }],
  );
  for (const protectedPath of [
    '.github/workflows/ci.yml',
    'src/../docs/file.md',
    'src/.env',
    'src/.prettierrc.ts',
    'src/.hidden/component.tsx',
    'src/prettier.config.ts',
    'src/vite.config.ts',
    'src/eslint.config.ts',
    'tests/vitest.config.ts',
    'tests/playwright.CONFIG.ts',
    'package.json',
    'firestore.rules',
    'firebase.json',
    'firestore.indexes.json',
    'tests/another.mjs',
  ])
    assert.throws(() =>
      resolveEdits(
        [{ path: protectedPath, before: null, after: 'value' }],
        work,
      ),
    );
});

test('여러 파일의 독립 편집 충돌을 한 번에 보고하고 계획 전체를 거부한다', () => {
  const a = 'src/a.ts';
  const b = 'src/b.ts';
  const work = {
    files: new Map([
      [a, '100644'],
      [b, '100644'],
    ]),
    read: (path) => (path === a ? 'original' : 'same same'),
  };
  const edits = [
    { path: a, before: 'missing', after: 'new' },
    { path: a, before: 'new', after: 'later' },
    { path: b, before: 'same', after: 'unique' },
    { path: 'src/c.ts', before: null, after: 'valid' },
  ];
  assert.throws(
    () => resolveEdits(edits, work),
    (error) => {
      assert(error instanceof CorrectableEditError);
      assert.match(error.message, /src\/a\.ts \(1번째 편집\)/);
      assert.match(error.message, /src\/b\.ts \(3번째 편집\)/);
      assert.doesNotMatch(error.message, /2번째|src\/c\.ts/);
      return true;
    },
  );
  assert.throws(
    () =>
      resolveEdits(
        [...edits, { path: 'package.json', before: null, after: '{}' }],
        work,
      ),
    /허용 범위 밖/,
  );
});

test('차단 지적만 리뷰 승인을 막고 비차단 의견은 후속 검토로 표시한다', () => {
  const minor = {
    severity: 'minor',
    path: 'src/example.ts',
    line: 8,
    defect: '지적',
    impact: '영향',
    evidence: '증거',
    fix: '수정',
  };
  const review = { status: 'pass', summary: '검토', findings: [minor] };
  assert.deepEqual(validateReview(review), review);
  assert.match(
    reviewFindingSections(review.findings).join('\n'),
    /후속 검토.*\nsrc|후속 검토.*\n- src/,
  );
  assert.throws(
    () => validateReview({ ...review, status: 'changes_requested' }),
    /차단 지적/,
  );
  assert.throws(
    () =>
      validateReview({
        ...review,
        findings: [{ ...minor, severity: 'blocking' }],
      }),
    /차단 지적/,
  );
});

test('Claude 서명 오류로 게시된 미승인 PR만 리뷰를 재개한다', () => {
  const state = {
    version: 1,
    issue: 10,
    status: 'failed',
    code: 'run_error',
    branch,
    published: true,
    pr: 20,
    head,
    base: 'b'.repeat(40),
  };
  const encoded = Buffer.from(JSON.stringify(state)).toString('base64');
  const restored = readState(
    [
      {
        user: { login: 'github-actions[bot]', type: 'Bot' },
        body: `**AI 개발 · 실패**\n\nClaude API HTTP 400. (리뷰 요청 7회차, 추론 블록 또는 서명, 필드 messages.1.content.0)\n\n<!-- money-flow-ai-state:${encoded} -->`,
      },
    ],
    10,
  );
  assert.equal(restored.code, 'review_api_thinking');
  assert(canResumeReview(restored, 10));
  assert(!canResumeReview(state, 10));
  assert(!canResumeReview({ ...restored, reviewedHead: head }, 10));
  assert(!canResumeReview({ ...restored, observedHead: head }, 10));
  assert(!canResumeReview(restored, 11));
});

test('Claude 리뷰는 읽기 결과와 교정 지시를 보존하고 서명 블록을 보내지 않는다', async () => {
  const requests = [];
  let authorizedCalls = 0;
  const verdict = { status: 'pass', summary: '확인했습니다.', findings: [] };
  const models = createModels({
    keys: { claude: 'mock' },
    modelNames: { claude: 'mock' },
    log: () => {},
    beforeRequest: async () => {
      authorizedCalls++;
    },
    request: async (_url, init) => {
      const body = JSON.parse(init.body);
      requests.push(body);
      assert.equal(body.messages.length, 1);
      assert.equal(body.messages[0].role, 'user');
      assert(body.messages[0].content.every(({ type }) => type === 'text'));
      assert(!Object.hasOwn(body, 'thinking'));
      assert.doesNotMatch(
        reviewText(body),
        /private-thought|opaque-signature|private-redaction/,
      );
      if (requests.length === 1)
        return Response.json({
          stop_reason: 'tool_use',
          content: [
            {
              type: 'thinking',
              thinking: 'private-thought',
              signature: 'opaque-signature',
            },
            { type: 'redacted_thinking', data: 'private-redaction' },
            {
              type: 'tool_use',
              id: 'tool-1',
              name: 'read_file',
              input: { path: 'tests/sharing.spec.ts', line: 1 },
            },
          ],
        });
      return Response.json({
        stop_reason: 'end_turn',
        content: [
          {
            type: 'text',
            text:
              requests.length === 2 ? 'invalid JSON' : JSON.stringify(verdict),
          },
        ],
      });
    },
  });
  const result = await models.run({
    agent: 'claude',
    mode: 'review',
    instructions: 'test',
    context: 'initial evidence',
    inspect: () => 'trusted tool output',
  });
  assert.deepEqual(result, verdict);
  assert.equal(authorizedCalls, 3);
  assert.equal(requests.length, 3);
  for (const request of requests.slice(1)) {
    assert.match(reviewText(request), /initial evidence/);
    assert.match(reviewText(request), /trusted tool output/);
    assert.match(reviewText(request), /tests\/sharing\.spec\.ts/);
  }
  assert.match(reviewText(requests[2]), /교정한 리뷰 JSON/);
  assert.match(reviewText(requests[2]), /invalid JSON/);
});

function reviewText(body) {
  return body.messages[0].content.map(({ text }) => text).join('\n');
}

// Strips the breakpoint markers so consecutive requests can be compared.
function withoutCache(blocks) {
  return blocks.map((block) => {
    const copy = { ...block };
    delete copy.cache_control;
    return copy;
  });
}

function cacheMarkers(body) {
  const blocks = [
    ...body.system,
    ...body.messages.flatMap(({ content }) =>
      Array.isArray(content) ? content : [],
    ),
  ];
  return blocks.filter((block) => block.cache_control).length;
}

test('Claude 리뷰는 이전 요청의 블록을 접두부로 유지하고 턴 안내 앞에 캐시 지점을 둔다', async () => {
  const requests = [];
  const verdict = { status: 'pass', summary: '확인했습니다.', findings: [] };
  const read = (id) => ({
    stop_reason: 'tool_use',
    content: [
      {
        type: 'tool_use',
        id,
        name: 'read_file',
        input: { path: 'src/app/View.tsx', line: 1 },
      },
    ],
  });
  const responses = [read('one'), read('two')];
  const models = createModels({
    keys: { claude: 'mock' },
    modelNames: { claude: 'mock' },
    limits: { ...config.limits, reviewTurns: 4 },
    log: () => {},
    request: async (_url, init) => {
      requests.push(JSON.parse(init.body));
      return Response.json(
        responses[requests.length - 1] ?? {
          stop_reason: 'end_turn',
          content: [{ type: 'text', text: JSON.stringify(verdict) }],
        },
      );
    },
  });
  const result = await models.run({
    agent: 'claude',
    mode: 'review',
    instructions: 'test',
    context: 'initial evidence',
    inspect: () => '1: source',
  });
  assert.deepEqual(result, verdict);
  // The third request is the last but one of four, so it forces the result.
  assert.equal(requests.length, 3);
  for (const [index, request] of requests.entries()) {
    assert.deepEqual(request.system, requests[0].system);
    assert.deepEqual(request.system.at(-1).cache_control, {
      type: 'ephemeral',
    });
    assert.equal(Object.hasOwn(request, 'cache_control'), false);
    const content = request.messages[0].content;
    const finalRequest = index === 2;
    assert.equal(cacheMarkers(request), finalRequest ? 1 : 2);
    if (!finalRequest)
      assert.deepEqual(content.at(-2).cache_control, { type: 'ephemeral' });
    // The note for this request comes after the breakpoint.
    assert.equal(Object.hasOwn(content.at(-1), 'cache_control'), false);
    assert.match(content.at(-1).text, /남은 API 요청|최종 구조화 결과/);
    if (!index) continue;
    const previous = requests[index - 1].messages[0].content.slice(0, -1);
    assert.deepEqual(
      withoutCache(content.slice(0, previous.length)),
      withoutCache(previous),
    );
  }
  // The forced final request changes tool_choice and adds no message marker.
  assert.deepEqual(requests[2].tool_choice, { type: 'none' });
  assert.equal(Object.hasOwn(requests[1], 'tool_choice'), false);
});

test('리뷰에서 검증 부족과 사람의 판단이 필요한 경우를 각각 반환한다', () => {
  const verification = {
    status: 'verification_needed',
    summary: '터치 입력에서 네 모서리의 크기 조절을 확인해 주세요.',
    findings: [],
  };
  const human = {
    status: 'needs_human',
    summary: '공간이 부족하면 기존 노드 이동을 허용할지 결정해 주세요.',
    findings: [],
  };
  assert.deepEqual(validateReview(verification), verification);
  assert.deepEqual(validateReview(human), human);
  assert.throws(() => validateReview({ ...verification, summary: ' ' }));
});

test('Codex는 고정 지침을 input 첫 developer 메시지로 보내고 instructions에는 턴 안내만 둔다', async () => {
  const requests = [];
  const verdict = { status: 'pass', summary: '확인했습니다.', findings: [] };
  const models = createModels({
    keys: { codex: 'mock' },
    modelNames: { codex: 'mock' },
    limits: { ...config.limits, reviewTurns: 4 },
    log: () => {},
    request: async (_url, init) => {
      requests.push(JSON.parse(init.body));
      return Response.json({
        status: 'completed',
        output:
          requests.length === 1
            ? [
                {
                  type: 'function_call',
                  call_id: 'call-1',
                  name: 'read_file',
                  arguments: JSON.stringify({ path: 'src/a.ts', line: 1 }),
                },
              ]
            : [
                {
                  type: 'message',
                  content: [
                    { type: 'output_text', text: JSON.stringify(verdict) },
                  ],
                },
              ],
      });
    },
  });
  const result = await models.run({
    agent: 'codex',
    mode: 'review',
    instructions: 'fixed task instructions',
    context: 'initial evidence',
    inspect: () => '1: source',
  });
  assert.deepEqual(result, verdict);
  assert.equal(requests.length, 2);
  for (const request of requests) {
    const [developer, user] = request.input;
    assert.equal(developer.role, 'developer');
    assert.match(developer.content, /^fixed task instructions\n/);
    assert.doesNotMatch(developer.content, /남은 API 요청|최종 구조화 결과/);
    assert.deepEqual(user, { role: 'user', content: 'initial evidence' });
    // Only the note for this request is sent as top-level instructions.
    assert.doesNotMatch(request.instructions, /fixed task instructions/);
    assert.match(request.instructions, /남은 API 요청|최종 구조화 결과/);
  }
  assert.notEqual(requests[0].instructions, requests[1].instructions);
  // Later requests only append to the input sent before.
  assert.deepEqual(
    requests[1].input.slice(0, requests[0].input.length),
    requests[0].input,
  );
  assert.equal(requests[1].input.at(-1).type, 'function_call_output');
});

test('모델 호출 직전 승인이 철회되면 공급자에 요청하지 않는다', async () => {
  const models = createModels({
    keys: { codex: 'mock', claude: 'mock' },
    modelNames: { codex: 'mock', claude: 'mock' },
    beforeRequest: async () => {
      throw new Error('stop-before-request');
    },
    request: () => assert.fail('A stopped job must not contact a provider'),
  });
  await assert.rejects(
    models.run({
      agent: 'codex',
      mode: 'development',
      instructions: 'test',
      context: '{}',
    }),
    /stop-before-request/,
  );
});

for (const agent of ['codex', 'claude']) {
  const codex = agent === 'codex';
  for (const retrySucceeds of [true, false]) {
    test(`${agent} 개발 출력이 잘리면 같은 요청을 한 번만 재시도한다 (${retrySucceeds ? '복구' : '실패'})`, async (t) => {
      const deadlines = t.mock.method(AbortSignal, 'timeout');
      const requests = [];
      let guarded = 0;
      const completed = {
        status: 'completed',
        title: '🐛 화면: 표시 수정',
        summary: '표시를 수정합니다.',
        protectedPaths: [],
        edits: [{ path: 'src/example.ts', before: 'old', after: 'new' }],
      };
      const models = createModels({
        keys: { codex: 'mock', claude: 'mock' },
        modelNames: { codex: 'mock', claude: 'mock' },
        beforeRequest: async () => {
          guarded++;
        },
        log: () => {},
        request: async (_url, init) => {
          requests.push(JSON.parse(init.body));
          if (requests.length === 2 && retrySucceeds)
            return Response.json(
              !codex
                ? {
                    stop_reason: 'end_turn',
                    content: [
                      { type: 'text', text: JSON.stringify(completed) },
                    ],
                  }
                : {
                    status: 'completed',
                    output: [
                      {
                        content: [
                          {
                            type: 'output_text',
                            text: JSON.stringify(completed),
                          },
                        ],
                      },
                    ],
                  },
            );
          return Response.json(
            !codex
              ? {
                  stop_reason: 'max_tokens',
                  content: [{ type: 'text', text: '{"status":' }],
                }
              : {
                  status: 'incomplete',
                  incomplete_details: { reason: 'max_output_tokens' },
                  output: [
                    { content: [{ type: 'output_text', text: '{"status":' }] },
                  ],
                },
          );
        },
      });
      const run = models.run({
        agent,
        mode: 'development',
        instructions: 'test',
        context: '{}',
      });
      if (retrySucceeds) assert.deepEqual(await run, completed);
      else await assert.rejects(run, /출력 토큰 한도/);
      assert.equal(guarded, 2);
      assert.deepEqual(
        deadlines.mock.calls.map(({ arguments: args }) => args[0]),
        [240_000, 240_000],
      );
      assert.equal(requests.length, 2);
      const field = codex ? 'max_output_tokens' : 'max_tokens';
      assert.equal(requests[0][field], codex ? 12_000 : 24_000);
      assert.deepEqual(requests[1], {
        ...requests[0],
        [field]: codex ? 18_000 : 36_000,
      });
    });
  }
}

for (const agent of ['codex', 'claude']) {
  for (const mode of ['development', 'review']) {
    for (const readsSpec of [true, false]) {
      test(`${agent} ${mode} UI 검증에 읽기 한도를 따로 확보하고 본문 확인을 요구한다 (${readsSpec ? '확인' : '누락'})`, async () => {
        const codex = agent === 'codex';
        const verdict =
          mode === 'development'
            ? {
                status: 'completed',
                title: '🐛 화면: 표시 수정',
                summary: '표시를 수정합니다.',
                protectedPaths: [],
                edits: [
                  { path: 'src/app/View.tsx', before: 'old', after: 'new' },
                ],
              }
            : { status: 'pass', summary: '검토했습니다.', findings: [] };
        const text = JSON.stringify(verdict);
        const done = codex
          ? {
              status: 'completed',
              output: [{ content: [{ type: 'output_text', text }] }],
            }
          : { stop_reason: 'end_turn', content: [{ type: 'text', text }] };
        const args = { path: 'tests/editor.spec.ts', line: 12 };
        const read = codex
          ? {
              status: 'completed',
              output: [
                {
                  type: 'function_call',
                  name: 'read_file',
                  arguments: JSON.stringify(args),
                  call_id: 'read',
                },
              ],
            }
          : {
              stop_reason: 'tool_use',
              content: [
                {
                  type: 'tool_use',
                  id: 'read',
                  name: 'read_file',
                  input: args,
                },
              ],
            };
        const requests = [];
        let inspected = false;
        const models = createModels({
          keys: { codex: 'mock', claude: 'mock' },
          modelNames: { codex: 'mock', claude: 'mock' },
          limits: {
            ...config.limits,
            turns: 1,
            reviewTurns: 1,
            toolCallsTotal: 0,
          },
          log: () => {},
          request: async (_url, init) => {
            requests.push(JSON.parse(init.body));
            return Response.json(requests.length === 2 ? read : done);
          },
        });
        const result = await models.run({
          agent,
          mode,
          instructions: 'test',
          context: '{}',
          inspect(name, input) {
            assert.equal(name, 'read_file');
            assert.deepEqual(input, args);
            inspected = readsSpec;
            return inspected ? '12: test(...)' : '본문을 찾을 수 없습니다.';
          },
          needsUiSpec: () => !inspected,
        });
        assert.equal(requests.length, 3);
        const schema = codex
          ? requests[0].text.format.schema
          : requests[0].output_config.format.schema;
        assert(
          Object.hasOwn(
            schema.properties,
            mode === 'review' ? 'findings' : 'edits',
          ),
        );
        assert.equal(
          requests[0][codex ? 'max_output_tokens' : 'max_tokens'],
          !codex && mode === 'development' ? 24_000 : 12_000,
        );
        const noTools = codex ? 'none' : { type: 'none' };
        assert.deepEqual(requests[0].tool_choice, noTools);
        // Claude keeps the same tools so earlier thinking blocks stay valid.
        if (codex)
          assert.deepEqual(
            requests[1].tools.map(({ name }) => name),
            ['read_file'],
          );
        else assert.deepEqual(requests[1].tools, requests[0].tools);
        assert.equal(requests[1].tool_choice, undefined);
        assert.deepEqual(requests[2].tool_choice, noTools);
        if (readsSpec) assert.deepEqual(result, verdict);
        else {
          assert.equal(result.status, 'needs_human');
          assert.equal(result.summary, uiSpecUnreadMessage);
          assert.equal(result.blockedOnUiSpec, true);
        }
      });
    }
  }
}

test('UI 본문 확인 실패의 이전 기록은 미게시 작업에서 새 승인으로 한 번만 재개한다', () => {
  const state = {
    version: 1,
    issue: 10,
    status: 'needs_human',
    code: 'run_error',
    attempts: 3,
    head,
    base: head,
    issueHash: fingerprint(issue),
    approval: 41,
  };
  const marker =
    '<!-- money-flow-ai-state:' +
    Buffer.from(JSON.stringify(state)).toString('base64') +
    ' -->';
  const record = {
    user: { login: 'github-actions[bot]', type: 'Bot' },
    body: `**AI 개발 · needs_human**\n\n${uiSpecUnreadMessage}\n\nGenerated by Codex\n\n${marker}`,
  };
  const restored = readState([record], 10);
  const event = { action: 'labeled', issue, sender: { login: 'owner' } };
  const approval = { id: 42, event: 'labeled', actor: { login: 'owner' } };
  assert.equal(restored.code, 'ui_spec_unread');
  assert(canRestartUnpublished(restored, event, approval));
  assert(
    !canRestartUnpublished({ ...restored, uiSpecRestarts: 1 }, event, approval),
  );
  assert(
    !canRestartUnpublished(
      { ...restored, published: true, pr: 11 },
      event,
      approval,
    ),
  );
  assert(!canRestartUnpublished(restored, event, { ...approval, id: 41 }));
});

test('GitHub 일시 오류는 읽기 요청만 재시도한다', async () => {
  let calls = 0;
  const gh = createGitHub({
    token: 'mock',
    request: async () => {
      calls++;
      if (calls <= 2) throw new TypeError('fetch failed');
      return Response.json({ ok: true });
    },
    sleep: async () => {},
  });
  assert.deepEqual(await gh.repo('/issues/10'), { ok: true });
  assert.equal(calls, 3);
  calls = 0;
  await assert.rejects(
    gh.repo('/issues/10/comments', {
      method: 'POST',
      data: { body: 'example' },
    }),
    /POST .*전송 실패/,
  );
  assert.equal(calls, 1);
});

test('새 승인으로만 미게시 준비 실패를 한 번 재개한다', () => {
  const state = {
    status: 'failed',
    attempts: 0,
    head,
    base: head,
    issueHash: fingerprint(issue),
    approval: 41,
  };
  const event = { action: 'labeled', issue, sender: { login: 'owner' } };
  const approval = { id: 42, event: 'labeled', actor: { login: 'owner' } };
  assert(canRestartUnpublished(state, event, approval));
  assert(!canRestartUnpublished(state, event, { ...approval, id: 41 }));
  assert(
    !canRestartUnpublished(state, { ...event, action: 'opened' }, approval),
  );
  assert(
    !canRestartUnpublished(
      state,
      { ...event, issue: { ...issue, body: 'changed' } },
      approval,
    ),
  );
  for (const change of [
    { preflightRestarts: 1 },
    { attempts: 1 },
    { published: true },
    { pr: 20 },
    { status: 'waiting_ci' },
  ]) {
    assert(!canRestartUnpublished({ ...state, ...change }, event, approval));
  }
});

test('게시 전 일반 중단은 정확한 실행 번호와 유지된 승인으로만 수동 재시작한다', () => {
  const state = {
    status: 'needs_human',
    code: 'run_error',
    run: 46349180032,
    head,
    base: head,
    issueHash: fingerprint(issue),
    approval: 41,
  };
  const approval = { id: 41, event: 'labeled', actor: { login: 'owner' } };
  const run = String(state.run);
  assert(canRestartAfterHuman(state, issue, approval, run));
  assert(!canRestartAfterHuman(state, issue, approval, '46349180031'));
  const baselineFailure = { ...state, code: 'validation_baseline_failed' };
  assert(canRestartAfterHuman(baselineFailure, issue, approval, run));
  assert(
    !canRestartAfterHuman(
      { ...baselineFailure, published: true },
      issue,
      approval,
      run,
    ),
  );
  assert(!canRestartAfterHuman(state, issue, { ...approval, id: 42 }, run));
  assert(
    !canRestartAfterHuman(state, issue, { ...approval, actor: null }, run),
  );
  for (const change of [
    { published: true },
    { pr: 20 },
    { observedHead: head },
    { head: 'b'.repeat(40) },
    { status: 'developing' },
    { code: 'dependency_blocked' },
  ]) {
    assert(
      !canRestartAfterHuman({ ...state, ...change }, issue, approval, run),
    );
  }
  for (const change of [
    { body: 'changed' },
    { labels: [] },
    { labels: [...issue.labels, { name: 'ai:stop' }] },
    { state: 'closed' },
  ]) {
    assert(
      !canRestartAfterHuman(state, { ...issue, ...change }, approval, run),
    );
  }
});

test('요약 누락으로 중단된 이전 개발 기록을 게시 전에만 재시작한다', () => {
  const approval = { id: 41, event: 'labeled', actor: { login: 'owner' } };
  const state = {
    version: 1,
    issue: 10,
    status: 'failed',
    code: 'run_error',
    run: 47061164852,
    head,
    base: head,
    issueHash: fingerprint(issue),
    approval: approval.id,
  };
  const marker = Buffer.from(JSON.stringify(state)).toString('base64');
  const restored = readState(
    [
      {
        user: { login: 'github-actions[bot]', type: 'Bot' },
        body: `**AI 개발 · 실패**\n\n개발 결과의 요약이 비어 있습니다.\n\n<!-- money-flow-ai-state:${marker} -->`,
      },
    ],
    state.issue,
  );
  assert.equal(restored.code, 'development_summary_missing');
  assert(canRestartAfterHuman(restored, issue, approval, String(state.run)));
  assert(
    !canRestartAfterHuman(
      { ...restored, published: true },
      issue,
      approval,
      String(state.run),
    ),
  );
});

test('게시 전 Codex 시간 초과 기록만 수동 재시작할 수 있다', () => {
  const approval = { id: 41, event: 'labeled', actor: { login: 'owner' } };
  const state = {
    version: 1,
    issue: 10,
    status: 'failed',
    code: 'run_error',
    run: 46824997485,
    head,
    base: head,
    issueHash: fingerprint(issue),
    approval: approval.id,
  };
  const restore = (stage, reason, changes = {}) => {
    const marker = Buffer.from(
      JSON.stringify({ ...state, ...changes }),
    ).toString('base64');
    return readState(
      [
        {
          user: { login: 'github-actions[bot]', type: 'Bot' },
          body:
            '**AI 개발 · 실패**\n\n' +
            `Codex API 응답을 확인할 수 없습니다. (${stage}, ${reason})\n\n` +
            `<!-- money-flow-ai-state:${marker} -->`,
        },
      ],
      state.issue,
    );
  };
  const run = String(state.run);
  for (const [stage, reason] of [
    ['개발 요청 9회차', '요청 시간 초과'],
    ['개발 요청 4회차', '요청 시간 초과'],
    ['개발 요청 2회차', '요청 시간 초과'],
    ['개발 요청 2회차', '응답 대기 시간 초과'],
  ]) {
    assert(canRestartAfterHuman(restore(stage, reason), issue, approval, run));
  }

  const timeout = restore('개발 요청 9회차', '요청 시간 초과');
  assert(!canRestartAfterHuman(timeout, issue, approval, '1'));
  assert(
    !canRestartAfterHuman(
      { ...timeout, published: true },
      issue,
      approval,
      run,
    ),
  );
  assert(!canRestartAfterHuman(timeout, issue, { ...approval, id: 42 }, run));
  assert(
    !canRestartAfterHuman(
      restore('개발 요청 9회차', 'HTTP 응답 수신 실패'),
      issue,
      approval,
      run,
    ),
  );
  assert(
    !canRestartAfterHuman(
      restore('리뷰 요청 9회차', '요청 시간 초과'),
      issue,
      approval,
      run,
    ),
  );
});

test('격리 검사 오류는 실패한 단계와 환경 오류를 구분한다', () => {
  assert.match(new ValidationFailure(24).message, /build/);
  assert.match(new ValidationFailure(25).message, /test:firestore/);
  assert.match(new ValidationFailure(26).message, /test:e2e/);
  assert.match(new ValidationFailure(19).message, /후보 파일 복사/);
  const failure = new ValidationFailure(
    23,
    '\nFAIL store.test.ts\nExpected: 96',
  );
  assert.match(failure.diagnostics, /FAIL store.test.ts/);
  assert.match(failure.diagnostics, /Expected: 96/);
  assert.equal(new ValidationFailure(125).stage, undefined);
  assert.match(
    new ValidationFailure(null, '', 'ETIMEDOUT').message,
    /시간 한도 초과/,
  );
  assert.match(
    new ValidationFailure(null, '', 'ENOBUFS').message,
    /출력 한도 초과/,
  );
});

test('이전 격리 검사 실패 기록도 새 승인으로 한 번만 재개한다', () => {
  const state = {
    version: 1,
    issue: 10,
    status: 'needs_human',
    code: 'run_error',
    attempts: 1,
    head,
    base: head,
    issueHash: fingerprint(issue),
    approval: 41,
    preflightRestarts: 1,
  };
  const marker =
    '<!-- money-flow-ai-state:' +
    Buffer.from(JSON.stringify(state)).toString('base64') +
    ' -->';
  const record = {
    user: { login: 'github-actions[bot]', type: 'Bot' },
    body:
      '**AI 개발 · needs_human**\n\n후보 코드의 격리 검사가 실패했습니다. 실행 로그에서 실패 단계를 확인하세요.\n\nGenerated by Codex\n\n' +
      marker,
  };
  const restored = readState([record], 10);
  const event = { action: 'labeled', issue, sender: { login: 'owner' } };
  const approval = { id: 42, event: 'labeled', actor: { login: 'owner' } };
  assert(canRestartUnpublished(restored, event, approval));
  assert(!canRestartUnpublished(state, event, approval));
  assert(
    !canRestartUnpublished(
      { ...restored, validationRestarts: 1 },
      event,
      approval,
    ),
  );
  assert(
    !canRestartUnpublished({ ...restored, published: true }, event, approval),
  );
  const latestState = {
    ...state,
    code: 'validation_failed',
    validationRestarts: 1,
  };
  const latestRecord = {
    ...record,
    body:
      '**AI 개발 · needs_human**\n\n격리 검사 실패 · test. Actions 로그에서 상세 내용을 확인하세요.\n\nGenerated by Codex\n\n<!-- money-flow-ai-state:' +
      Buffer.from(JSON.stringify(latestState)).toString('base64') +
      ' -->',
  };
  const failedTest = readState([latestRecord], 10);
  assert(canRestartUnpublished(failedTest, event, approval));
  // A run that stopped after an in-run repair is still unpublished.
  assert(
    canRestartUnpublished({ ...failedTest, attempts: 2 }, event, approval),
  );
  assert(
    !canRestartUnpublished({ ...failedTest, attempts: 0 }, event, approval),
  );
  assert(
    !canRestartUnpublished(
      { ...failedTest, validationRestarts: 2 },
      event,
      approval,
    ),
  );
});

test('실패와 재실행·병합을 한 댓글에 기록하고 이전 실행은 현재 상태를 바꾸지 않는다', async () => {
  const comments = [];
  const calls = [];
  const user = { login: 'github-actions[bot]', type: 'Bot' };
  const client = (runId, runAttempt = 1) =>
    createGitHub({
      token: 'mock',
      runId,
      runAttempt,
      request: async (url, { method, body }) => {
        calls.push(method);
        if (method === 'GET') return Response.json(comments);
        const text = JSON.parse(body).body;
        if (method === 'POST') {
          const entry = { id: 1, user, body: text };
          comments.push(entry);
          return Response.json(entry);
        }
        assert.match(url, /\/issues\/comments\/1$/);
        comments[0].body = text;
        return Response.json(comments[0]);
      },
    });
  const first = client(100);
  const state = { version: 1, issue: 10, run: 100, head: 'head' };
  await Promise.all([
    first.record(state, 'developing', '검사를 시작합니다.'),
    first.record(state, 'developing', '내부 단계입니다.', 'developing', {
      visible: false,
    }),
  ]);
  state.validationStage = 'typecheck';
  await first.record(state, 'developing', '내부 단계입니다.', 'developing', {
    visible: false,
  });
  assert.equal((await first.state(10)).validationStage, 'typecheck');
  await first.record(state, 'ci_failed', '타입 검사 실패');
  const second = client(101);
  const resumed = { ...(await second.state(10)), pr: 20, head: 'new-head' };
  await second.record(
    resumed,
    'waiting_ci',
    '재개 및 [Claude 리뷰](https://example.com/review) 통과',
  );
  assert.match(comments[0].body, /2차 실행 · CI 대기/);
  const waitingForCI = await second.state(10);
  await client(102).recordClosureNotice(10, true);
  assert.match(comments[0].body, /병합 확인 불가/);
  assert.deepEqual(await second.state(10), waitingForCI);
  const callCount = calls.filter((method) => method === 'PATCH').length;
  await client(102).recordClosureNotice(10, true);
  assert.equal(calls.filter((method) => method === 'PATCH').length, callCount);
  await client(103).recordClosureNotice(10, false);
  assert.doesNotMatch(comments[0].body, /병합 확인 불가/);
  assert.deepEqual(await second.state(10), waitingForCI);
  await second.record(resumed, 'merged', 'main 병합');
  await second.record(resumed, 'completed', '이슈 종료');
  const completedBody = comments[0].body;
  await client(100).record(state, 'ci_failed', '타입 검사 실패');
  assert.equal(comments[0].body, completedBody);
  await client(100).record(state, 'failed', '이전 실행의 추가 결과');
  assert.equal(comments.length, 1);
  assert.equal(calls.filter((method) => method === 'POST').length, 1);
  const body = comments[0].body;
  assert.match(body, /^\*\*AI 개발 · 2차 실행 · 완료\*\*/);
  assert.equal(body.match(/타입 검사 실패/g).length, 1);
  assert.match(
    body,
    /검사를 시작합니다[\s\S]*타입 검사 실패[\s\S]*이전 실행의 추가 결과[\s\S]*Claude 리뷰[\s\S]*main 병합[\s\S]*이슈 종료/,
  );
  assert.match(body, /actions\/runs\/100\/attempts\/1/);
  assert.match(body, /actions\/runs\/101\/attempts\/1/);
  assert.match(body, /pull\/20/);
  assert.doesNotMatch(body, /내부 단계입니다|<details>/);
  assert.equal((await second.state(10)).head, 'new-head');
  assert.equal((await second.state(10)).status, 'completed');
});

test('긴 진행 기록은 이전 실행부터 줄이고 현재 상태와 회차를 보존한다', () => {
  const history = { runs: [] };
  const state = { version: 1, issue: 10, status: 'developing' };
  for (let id = 1; id <= 80; id++) {
    const execution = { id, attempt: 1 };
    for (let step = 1; step <= 10; step++) {
      appendProgress(
        history,
        execution,
        state,
        `${id}/${step} ${'검사 결과 '.repeat(24)}`,
        true,
      );
    }
  }
  const marker = '<!-- money-flow-ai-state:';
  const body = renderProgress(history, state, 'han41858/money-flow', marker);
  assert(body.length <= 65_536);
  assert.match(body, /80차 실행 · 개발 중/);
  const restored = progressHistory(body);
  assert(restored.archived.count > 0);
  assert.match(
    body,
    new RegExp(`actions/runs/${restored.archived.through.id}/`),
  );
  assert.equal(
    appendProgress(restored, { id: 1, attempt: 1 }, state, '늦은 결과', true),
    null,
  );
  assert.equal(restored.runs.at(-1).entries.length, 10);
});

test('기존 봇 댓글을 재사용하고 펼친 기록과 종료 사유를 가져온다', async () => {
  const user = { login: 'github-actions[bot]', type: 'Bot' };
  const legacy = (id, status, body) => ({
    id,
    user,
    body: `**AI 개발 · ${status}**\n\n${body}\n\nGenerated by Codex\n\n<!-- money-flow-ai-state:${Buffer.from(JSON.stringify({ version: 1, issue: 10, run: 23, status, code: status })).toString('base64')} -->`,
  });
  const previous = legacy(
    1,
    'developing',
    '준비\n\n<details><summary>진행 기록</summary>\n\n- 12:10 developing · 준비\n\n</details>',
  );
  const stopped = legacy(
    2,
    'needs_human',
    '위치를 결정해 주세요.\n\n[기존 PR](https://example.com/pr)',
  );
  let saved;
  const gh = createGitHub({
    token: 'mock',
    runId: 24,
    request: async (url, { method, body }) => {
      if (method === 'GET') return Response.json([previous, stopped]);
      assert.equal(method, 'PATCH');
      assert.match(url, /\/issues\/comments\/2$/);
      saved = JSON.parse(body).body;
      return Response.json({ id: 2 });
    },
  });
  const state = await gh.state(10);
  await gh.record(state, 'developing', '다시 시작합니다.');
  assert.match(saved, /2차 실행 · 개발 중/);
  assert.match(saved, /12:10 developing · 준비/);
  assert.match(saved, /위치를 결정해 주세요\. \[기존 PR\]/);
  assert.doesNotMatch(saved, /<details>/);
  assert.equal(
    readState(
      [previous, { ...stopped, body: saved }, legacy(3, 'failed', '늦은 기록')],
      10,
    ).status,
    'developing',
  );
});

test('검사 실패를 보완하는 동안에도 리뷰 지적을 유지한다', () => {
  const feedback = createFeedback();
  const context = () => JSON.parse(feedback.context(issue));
  assert.deepEqual(context(), { title: issue.title, body: issue.body });
  const findings = [{ severity: 'P2', title: 'Example finding' }];
  assert(feedback.reviewed(findings));
  feedback.failed(new ValidationFailure(21, 'error TS2322'));
  assert.equal(context().feedback, JSON.stringify(findings));
  assert.equal(context().validation.stage, 'typecheck');
  assert.match(context().validation.diagnostics, /TS2322/);
  feedback.passed();
  assert.equal(context().validation, undefined);
  assert.equal(context().feedback, JSON.stringify(findings));
  assert(!feedback.reviewed(findings));
  assert(feedback.reviewed([]));
});

test('Claude 개발은 고정 system을 유지하고 턴 지시를 아직 보내지 않은 사용자 메시지에 덧붙인다', async () => {
  const verdict = {
    status: 'completed',
    title: '🐛 화면: 표시 수정',
    summary: '표시를 수정합니다.',
    protectedPaths: [],
    edits: [{ path: 'src/app/View.tsx', before: 'old', after: 'new' }],
  };
  const responses = [
    {
      stop_reason: 'tool_use',
      content: [
        { type: 'thinking', thinking: '', signature: 'signed' },
        {
          type: 'tool_use',
          id: 'read',
          name: 'read_file',
          input: { path: 'src/app/View.tsx', line: 1 },
        },
      ],
    },
    {
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: JSON.stringify(verdict) }],
    },
  ];
  const requests = [];
  const models = createModels({
    keys: { claude: 'mock' },
    modelNames: { claude: 'mock' },
    limits: { ...config.limits, turns: 3 },
    log: () => {},
    request: async (_url, init) => {
      requests.push(JSON.parse(init.body));
      return Response.json(responses[requests.length - 1]);
    },
  });
  const result = await models.run({
    agent: 'claude',
    mode: 'development',
    instructions: 'test',
    context: '{}',
    inspect: () => '1: old',
  });
  assert.equal(result.status, 'completed');
  assert.equal(requests.length, 2);
  // Thinking blocks stay valid only while the system prompt and the earlier
  // messages are unchanged, so the turn note never lands in either.
  assert.deepEqual(requests[0].system, requests[1].system);
  assert.doesNotMatch(
    requests[0].system[0].text,
    /남은 API 요청|최종 구조화 결과/,
  );
  // tools and system are cached by the system breakpoint. Automatic caching
  // covers the messages until the forced final request.
  assert.deepEqual(requests[0].system.at(-1).cache_control, {
    type: 'ephemeral',
  });
  assert.deepEqual(requests[0].cache_control, { type: 'ephemeral' });
  assert.equal(Object.hasOwn(requests[1], 'cache_control'), false);
  assert.deepEqual(requests[1].tool_choice, { type: 'none' });
  for (const request of requests) assert.equal(cacheMarkers(request), 1);
  const [first] = requests[0].messages;
  assert.equal(first.role, 'user');
  assert.match(
    first.content,
    /^\{\}\n\n이번 요청을 포함해 남은 API 요청은 3회입니다/,
  );
  assert.match(first.content, /한꺼번에 호출하세요/);
  assert.deepEqual(requests[1].messages[0], first);
  const [, assistant, results] = requests[1].messages;
  assert.equal(assistant.role, 'assistant');
  assert.equal(assistant.content[0].signature, 'signed');
  assert.equal(results.role, 'user');
  assert.equal(results.content[0].type, 'tool_result');
  assert.equal(results.content.at(-1).type, 'text');
  assert.match(results.content.at(-1).text, /in_progress는 사용할 수 없습니다/);
  assert.equal(requests[1].messages.length, 3);
});

test('결과를 강제한 턴의 in_progress는 요약이 비어도 편집 후보 미제출로 끝난다', async () => {
  const unfinished = {
    status: 'in_progress',
    title: '',
    summary: '',
    protectedPaths: [],
    edits: [],
  };
  const requests = [];
  const models = createModels({
    keys: { claude: 'mock' },
    modelNames: { claude: 'mock' },
    limits: { ...config.limits, turns: 2 },
    log: () => {},
    request: async (_url, init) => {
      requests.push(JSON.parse(init.body));
      return Response.json({
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: JSON.stringify(unfinished) }],
      });
    },
  });
  const result = await models.run({
    agent: 'claude',
    mode: 'development',
    instructions: 'test',
    context: '{}',
    inspect: () => '',
  });
  assert.equal(result.status, 'needs_human');
  assert.equal(result.candidateIncomplete, true);
  assert.equal(requests.length, 2);
  // The continuation request is a new user message after the reply.
  assert.deepEqual(
    requests[1].messages.map(({ role }) => role),
    ['user', 'assistant', 'user'],
  );
});

test('진행 댓글은 작업의 개발 모델 이름으로 서명한다', () => {
  const marker = '<!-- money-flow-ai-state:';
  for (const [developer, name] of [
    [undefined, 'Codex'],
    ['codex', 'Codex'],
    ['claude', 'Claude'],
  ]) {
    const history = { runs: [] };
    const state = { version: 1, issue: 10, status: 'developing', developer };
    appendProgress(history, { id: 1, attempt: 1 }, state, '시작합니다.', true);
    const body = renderProgress(history, state, 'han41858/money-flow', marker);
    assert.match(body, new RegExp(`\\n\\nGenerated by ${name}\\n\\n`));
    assert.deepEqual(progressHistory(body).runs.length, 1);
  }
});

test('Claude 개발은 UI 테스트 확인 턴에도 도구와 이전 메시지를 그대로 보낸다', async () => {
  const verdict = {
    status: 'completed',
    title: '🐛 화면: 표시 수정',
    summary: '표시를 수정합니다.',
    protectedPaths: [],
    edits: [{ path: 'src/app/View.tsx', before: 'old', after: 'new' }],
  };
  const thinking = { type: 'thinking', thinking: '', signature: 'signed' };
  const responses = [
    {
      stop_reason: 'end_turn',
      content: [thinking, { type: 'text', text: JSON.stringify(verdict) }],
    },
    {
      stop_reason: 'tool_use',
      content: [
        thinking,
        {
          type: 'tool_use',
          id: 'find',
          name: 'find_in_file',
          input: { path: 'tests/editor.spec.ts', query: 'View' },
        },
        {
          type: 'tool_use',
          id: 'read',
          name: 'read_file',
          input: { path: 'tests/editor.spec.ts', line: 12 },
        },
      ],
    },
    {
      stop_reason: 'end_turn',
      content: [thinking, { type: 'text', text: JSON.stringify(verdict) }],
    },
  ];
  const requests = [];
  const calls = [];
  let inspected = false;
  const models = createModels({
    keys: { claude: 'mock' },
    modelNames: { claude: 'mock' },
    log: () => {},
    request: async (_url, init) => {
      requests.push(JSON.parse(init.body));
      return Response.json(responses[requests.length - 1]);
    },
  });
  const result = await models.run({
    agent: 'claude',
    mode: 'development',
    instructions: 'test',
    context: '{}',
    inspect(name) {
      calls.push(name);
      inspected = true;
      return '12: test(...)';
    },
    needsUiSpec: () => !inspected,
  });
  assert.deepEqual(result.edits, verdict.edits);
  assert.equal(requests.length, 3);
  assert.deepEqual(calls, ['read_file']);
  for (const [index, request] of requests.entries()) {
    assert.deepEqual(request.system, requests[0].system);
    // Only the forced final request leaves out the automatic breakpoint.
    assert.equal(
      Object.hasOwn(request, 'cache_control'),
      !Object.hasOwn(request, 'tool_choice'),
    );
    assert.deepEqual(request.tools, requests[0].tools);
    if (!index) continue;
    // Every earlier message is resent unchanged, thinking blocks included.
    const previous = requests[index - 1].messages;
    assert.deepEqual(request.messages.slice(0, previous.length), previous);
  }
  const results = requests[2].messages.at(-1).content;
  assert.match(
    results[0].content,
    /read_file로만 읽을 수 있어 이 호출은 실행되지 않았습니다/,
  );
  assert.equal(results[1].content, '12: test(...)');
});

for (const recovers of [true, false]) {
  test(`마지막 Claude 리뷰 형식 오류는 도구 없이 한 번 교정한다 (${recovers})`, async () => {
    const requests = [];
    const models = createModels({
      keys: { claude: 'mock' },
      modelNames: { claude: 'mock' },
      limits: { ...config.limits, reviewTurns: 1 },
      log: () => {},
      request: async (_url, init) => {
        requests.push(JSON.parse(init.body));
        const result = {
          status: 'pass',
          summary: recovers && requests.length > 1 ? '검토했습니다.' : '',
          findings: [],
        };
        return Response.json({
          stop_reason: 'end_turn',
          content: [{ type: 'text', text: JSON.stringify(result) }],
        });
      },
    });
    const result = await models.run({
      agent: 'claude',
      mode: 'review',
      instructions: 'test',
      context: '{}',
    });
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[1].tool_choice, { type: 'none' });
    assert.equal(result.status, recovers ? 'pass' : 'needs_human');
    assert.equal(result.invalidReviewResult, recovers ? undefined : true);
  });
}

test('Actions 요약은 완료, 중복 건너뜀, 리뷰 승인 대기를 구분한다', () => {
  const repo = 'han41858/money-flow';
  const state = { pr: 250, status: 'completed' };
  assert.match(workflowSummary(repo, 245, state), /머지 및 이슈 종료 완료/);
  assert.match(
    workflowSummary(repo, 245, state, '중복 실행 건너뜀'),
    /중복 실행 건너뜀/,
  );
  const pending = workflowSummary(
    repo,
    245,
    state,
    '현재 HEAD의 리뷰 승인 대기',
  );
  assert.match(pending, /리뷰 승인 대기/);
  assert.doesNotMatch(pending, /머지 및 이슈 종료 완료/);
  assert.match(pending, /issues\/245/);
  assert.match(pending, /pull\/250/);
});

test('초기화 실패는 일반 준비 단계와 별도로 두 번 재승인할 수 있다', () => {
  const state = {
    status: 'failed',
    code: 'initialization_failed',
    attempts: 0,
    base: head,
    head,
    approval: 40,
    issueHash: fingerprint(issue),
    preflightRestarts: 1,
  };
  const event = { action: 'labeled', issue, sender: { login: 'owner' } };
  const approval = { id: 41, event: 'labeled', actor: event.sender };
  assert(canRestartUnpublished(state, event, approval));
  assert(
    canRestartUnpublished(
      { ...state, initializationRestarts: 1 },
      event,
      approval,
    ),
  );
  assert(
    !canRestartUnpublished(
      { ...state, initializationRestarts: 2 },
      event,
      approval,
    ),
  );
  assert(
    !canRestartUnpublished({ ...state, code: 'run_error' }, event, approval),
  );
});

for (const minorOnly of [false, true]) {
  test(`리뷰 교정의 승인 허용 여부는 비차단 지적의 존재로 구분한다 (${minorOnly})`, async () => {
    const requests = [];
    const minor = {
      severity: 'minor',
      path: 'src/example.ts',
      line: 1,
      defect: '제안',
      impact: '영향',
      evidence: '근거',
      fix: '보완',
    };
    const findings = minorOnly ? [minor] : [];
    const models = createModels({
      keys: { claude: 'mock' },
      modelNames: { claude: 'mock' },
      limits: { ...config.limits, reviewTurns: 2 },
      log: () => {},
      request: async (_url, init) => {
        requests.push(JSON.parse(init.body));
        return Response.json({
          stop_reason: 'end_turn',
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                status: requests.length === 1 ? 'changes_requested' : 'pass',
                summary: '검토했습니다.',
                findings,
              }),
            },
          ],
        });
      },
    });
    const review = await models.run({
      agent: 'claude',
      mode: 'review',
      instructions: 'test',
      context: '{}',
    });
    assert.equal(review.status, minorOnly ? 'pass' : 'needs_human');
    assert.equal(requests.length, minorOnly ? 2 : 3);
  });
}

test('예약된 리뷰 보완은 진행 기록에서 보완 대기로 표시한다', () => {
  const history = { runs: [] };
  const state = {
    issue: 10,
    status: 'reviewing',
    code: 'review_repair_queued',
    updatedAt: '2026-12-03T10:00:00Z',
  };
  appendProgress(
    history,
    { id: 1, attempt: 1 },
    state,
    '보완을 예약했습니다.',
    true,
  );
  const body = renderProgress(
    history,
    state,
    'han41858/money-flow',
    '<!-- money-flow-ai-state:',
  );
  assert.match(body, /^\*\*AI 개발 · 1차 실행 · 리뷰 보완 대기\*\*/);
  assert.doesNotMatch(body, /사람 확인 필요/);
  assert.equal(progressHistory(body).runs[0].entries[0].status, 'reviewing');
});
