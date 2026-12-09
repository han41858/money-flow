import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  checkpoint,
  resolveEdits,
  restartEvidence,
  snapshot,
} from './workspace.mjs';
import {
  browserResults,
  browserTargetsArgs,
  reproducedTests,
  uiReproductionTargets,
} from './reproduction.mjs';
import {
  assertUiReproductionFixed,
  candidateReproduction,
} from './ui-validation.mjs';
import {
  BaselineFailure,
  confirmBaselineFailure,
  ReproductionFailure,
  retryValidationStage,
  reviewValidation,
  ValidationFailure,
} from './validation.mjs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const spec = { file: 'tests/editor.spec.ts', title: '금액이 읽힌다 (390px)' };
const passed = {
  ...spec,
  status: 'expected',
  outcome: 'passed',
  expected: 'passed',
  errors: [],
};
const failed = {
  ...spec,
  status: 'unexpected',
  outcome: 'failed',
  expected: 'passed',
  errors: [
    'Error: expect(received).toBe(expected) failed\nExpected: 20\nReceived: 10',
  ],
};

test('패키지 설치 전에도 재시작 참고 자료를 읽을 수 있다', () => {
  const directory = mkdtempSync(join(tmpdir(), 'money-flow-restart-test-'));
  try {
    cpSync(
      new URL('./', import.meta.url),
      join(directory, '.github/scripts/ai-development'),
      { recursive: true },
    );
    cpSync(
      new URL('../../../prettier.config.mjs', import.meta.url),
      join(directory, 'prettier.config.mjs'),
    );
    const output = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { restartEvidence } from './.github/scripts/ai-development/workspace.mjs';
       const path = 'src/example.ts';
       const work = { files: new Map([[path, '100644']]), read: () => 'export const value = 1;' };
       process.stdout.write(restartEvidence(work, path)[0].excerpt);`,
      ],
      { cwd: directory, encoding: 'utf8' },
    );
    assert.equal(output, '1: export const value = 1;');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('재시작 참고 자료는 지정한 추적 파일의 줄을 읽고 UI 테스트 확인을 대체하지 않는다', () => {
  const head = git('rev-parse', 'HEAD').trim();
  const work = snapshot(head, head);
  const spec = 'tests/cloud-session.spec.ts';
  const [entry] = restartEvidence(work, `${spec}:2,${spec}:2`);
  assert.equal(entry.path, spec);
  assert.equal(entry.line, 2);
  assert.match(entry.excerpt, /^2: /);
  assert(work.needsUiSpec([spec], [{ file: spec }]));
  assert.equal(restartEvidence(work, ' '), undefined);
  assert.throws(() => restartEvidence(work, '.env'), /읽기 허용/);
  assert.throws(() => restartEvidence(work, 'src/no-such-file.ts'), /추적 중/);
  assert.throws(() => restartEvidence(work, `${spec}:999999`), /범위/);
  assert.throws(
    () =>
      restartEvidence(
        work,
        Array.from({ length: 7 }, (_, n) => `${spec}:${n + 1}`).join(','),
      ),
    /최대 6개/,
  );
});

test('사용자 메시지 뒤에 Playwright 단언이 있으면 기준 실패로 인정한다', () => {
  for (const message of [
    ...failed.errors,
    'Error: 카드 글자 영역에 연결선이 보이지 않는다\n\nexpect(received).toBe(expected) // Object.is equality\n\nExpected: true\nReceived: false',
    'Error: 유형 선택기를 열면 노드가 평상시 표시 층을 벗어난다\n\nexpect(locator).not.toHaveCSS(expected) failed',
    'Error: 숫자가 맞다\n\nexpect(received).toBe(expected) // Object.is equality',
  ]) {
    assert.deepEqual(
      reproducedTests([{ ...failed, errors: [message] }], [spec]),
      [spec],
    );
  }
  for (const message of [
    'Error: 카드가 없다',
    'Error: 카드가 없다\n\nlocator could not be resolved',
    'TimeoutError: page.click timed out\n\nexpect(locator).toBeVisible()',
  ]) {
    assert.deepEqual(
      reproducedTests([{ ...failed, errors: [message] }], [spec]),
      [],
    );
  }
});

test('실패 후보를 읽어 수정분만 적용하고 게시할 때 합친 차이를 반환한다', () => {
  const head = git('rev-parse', 'HEAD').trim();
  const path = 'src/ai-validation-test-candidate.ts';
  const removal = 'src/features/editor/arrange.ts';
  const first = checkpoint(head, [
    { path, text: 'const state = 1;\n' },
    { path: removal, text: null },
  ]);
  const work = snapshot(head, first);
  assert.match(
    work.inspect('read_diff', { line: 1 }),
    /ai-validation-test-candidate/,
  );
  const observed = [];
  const onRead = (...location) => observed.push(location);
  assert.match(
    work.inspect('read_file', { path, line: 1 }, onRead),
    /state = 1/,
  );
  work.inspect('find_in_file', { path, text: 'state' }, onRead);
  work.inspect('read_file', { path: '.env', line: 1 }, onRead);
  assert.throws(() =>
    work.inspect('read_file', { path: 'src/missing.ts', line: 1 }, onRead),
  );
  assert.deepEqual(observed, [[path, 1], [path]]);
  const repair = resolveEdits(
    [{ path, before: 'state = 1', after: 'state = 2' }],
    work,
  );
  const second = checkpoint(first, repair);
  assert.deepEqual(snapshot(head, second).existingBranchEdits(), [
    { path, text: 'const state = 2;\n' },
    { path: removal, text: null },
  ]);
  assert.equal(git('rev-parse', 'HEAD').trim(), head);
  assert.equal(git('for-each-ref', '--points-at', second), '');
  assert.throws(
    () =>
      checkpoint(head, [{ path: '.github/workflows/ci.yml', text: 'changed' }]),
    /허용 범위/,
  );
});

test('긴 파일과 diff의 끝부분을 실제 줄 번호와 함께 읽는다', () => {
  const head = git('rev-parse', 'HEAD').trim();
  const path = 'src/long-read-example.ts';
  const content = Array.from(
    { length: 150 },
    (_, i) => `// ${i + 1} ${'x'.repeat(1200)}`,
  ).join('\n');
  const next = checkpoint(head, [{ path, text: content + '\n' }]);
  const work = snapshot(head, next);
  const reads = [];
  const tail = work.inspect('read_file', { path, line: -1 }, (...read) =>
    reads.push(read),
  );
  assert.match(tail, /^150: \/\/ 150 /m);
  assert.doesNotMatch(tail, /^1:|다음 줄 번호:/m);
  assert(tail.length <= 5500);
  assert.equal(reads[0][1], Number(/^\d+/.exec(tail)[0]));
  assert.match(work.inspect('read_diff', { line: -1 }), /\+\/\/ 150 /);
  const first = work.inspect('read_file', { path, line: 1 });
  assert.match(first, /^1: \/\/ 1 /m);
  assert.match(first, /다음 줄 번호: 5$/);
});

test('지정된 UI 재현 검사의 파일 본문만 읽기 확인에 사용한다', () => {
  const head = git('rev-parse', 'HEAD').trim();
  const work = snapshot(head, head);
  const changed = ['src/features/editor/arrange.ts'];
  work.inspect('read_file', { path: 'tests/storage.spec.ts', line: 1 });
  assert(work.needsUiSpec(changed, [spec]));
  work.inspect('read_file', { path: spec.file, line: 1 });
  assert(!work.needsUiSpec(changed, [spec]));
  const unread = snapshot(head, head);
  assert(unread.needsUiSpec(changed));
});

test('이슈의 UI 재현 검사는 파일과 정확한 제목으로 선택한다', () => {
  const issue = `## 재현\n수입과 계좌를 연결\n\n## UI 재현 테스트\n- ${spec.file} | ${spec.title}\n\n## 완료 기준\n레이블 확인`;
  assert.deepEqual(uiReproductionTargets(issue), [spec]);
  const [file, grep, title] = browserTargetsArgs([spec]);
  assert.equal(grep, '--grep');
  assert(new RegExp(file).test('/app/tests/editor.spec.ts'));
  assert(new RegExp(title).test(spec.title));
  assert(!new RegExp(title).test(spec.title + ' 다른 경우'));
  assert.throws(() =>
    uiReproductionTargets(
      '## UI 재현 테스트\n- ../playwright.config.ts | test',
    ),
  );
});

test('UI 재현 검사 형식 오류에 문제 줄과 서명 위치를 표시한다', () => {
  const issue = `## UI 재현 테스트\n\n- ${spec.file} | ${spec.title}\n\nGenerated by Codex`;
  assert.throws(
    () => uiReproductionTargets(issue),
    /5번째 줄.*예시: - tests\/cloud-session\.spec\.ts \|.*서명/,
  );
  assert.deepEqual(
    uiReproductionTargets(
      issue.replace('Generated by Codex', '## 작성\n\nGenerated by Codex'),
    ),
    [spec],
  );
});

test('Playwright 보고서에서 실제 결과와 단언의 기대값·실제값을 보존한다', () => {
  const report = {
    suites: [
      {
        suites: [
          {
            specs: [
              {
                file: 'editor.spec.ts',
                title: spec.title,
                tests: [
                  {
                    status: 'unexpected',
                    expectedStatus: 'passed',
                    results: [
                      {
                        status: 'failed',
                        errors: [{ message: failed.errors[0] }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
  assert.deepEqual(browserResults(report), [failed]);
});

test('리뷰에 검사한 HEAD와 재현 및 관련 테스트의 실제 결과를 전한다', () => {
  const related = {
    ...passed,
    file: 'tests/groups.spec.ts',
    title: '그룹 이동',
    status: 'skipped',
    outcome: 'skipped',
  };
  const unrelated = { ...passed, file: 'tests/storage.spec.ts' };
  const evidence = reviewValidation(
    'published-head',
    'https://github.com/han41858/money-flow/actions/runs/1',
    [unrelated, related, passed],
    [spec],
    [related.file],
  );
  assert.equal(evidence.head, 'published-head');
  assert.match(evidence.runUrl, /actions\/runs\/1$/);
  assert(evidence.isolatedChecksPassed.includes('test:e2e'));
  assert.equal(evidence.chromium.reported, 3);
  assert.equal(evidence.chromium.passed, 2);
  assert.deepEqual(
    evidence.chromium.tests.map(({ file, outcome }) => [file, outcome]),
    [
      [spec.file, 'passed'],
      [related.file, 'skipped'],
    ],
  );
});

test('재현 테스트와 지원 파일을 기준 트리에 적용하고 후보의 실제 통과를 확인한다', () => {
  const newTest = { path: spec.file, text: 'test(...)' };
  const fixture = { path: 'tests/exampleFixture.ts', text: 'fixture' };
  const changes = [
    newTest,
    { path: 'src/features/editor/arrange.ts', text: 'layout' },
    fixture,
    { path: 'tests/storage.spec.ts', text: 'unrelated test' },
  ];
  const cases = candidateReproduction({
    base: 'base',
    changes,
    targets: [spec],
    initialResults: [],
    createCheckpoint(head, edits) {
      assert.equal(head, 'base');
      assert.deepEqual(edits, [newTest, fixture]);
      return 'tests-only';
    },
    probe(head, targets) {
      assert.equal(head, 'tests-only');
      assert.deepEqual(targets, [spec]);
      return [failed];
    },
  });
  assert.deepEqual(cases, [spec]);
  assert.doesNotThrow(() => assertUiReproductionFixed([passed], cases));
  for (const result of [
    [],
    [failed],
    [{ ...passed, outcome: 'skipped' }],
    [{ ...passed, expected: 'failed' }],
  ])
    assert.throws(
      () => assertUiReproductionFixed(result, cases),
      ReproductionFailure,
    );
});

for (const [stage, status] of [
  ['typecheck', 21],
  ['build', 24],
]) {
  test(`재현용 기준 트리의 ${stage} 오류를 UI 재현 실패로 기록한다`, () => {
    const failure = new ValidationFailure(
      status,
      'tests/groups.spec.ts(35,5): error TS2554',
    );
    assert.equal(failure.stage, stage);
    assert.throws(
      () =>
        candidateReproduction({
          base: 'base',
          changes: [{ path: spec.file, text: 'test(...)' }],
          targets: [spec],
          createCheckpoint: () => 'tests-only',
          probe: () => {
            throw failure;
          },
        }),
      (error) => {
        assert(error instanceof ReproductionFailure);
        assert.equal(error.stage, 'UI 재현');
        assert.match(error.message, /수정 전 코드/);
        assert.match(
          error.diagnostics,
          /tests\/groups\.spec\.ts\(35,5\): error TS2554/,
        );
        retryValidationStage('candidate', error, () =>
          assert.fail('재현 단계는 별도로 다시 검사합니다.'),
        );
        return true;
      },
    );
  });
}

test('단언 오류를 재현하지 못하거나 지정 검사 일부만 실패한 UI 후보를 거부한다', () => {
  const changes = [{ path: 'src/features/editor/arrange.ts', text: 'layout' }];
  const infra = {
    ...failed,
    errors: ['UnknownError: Internal error opening backing store'],
  };
  for (const initialResults of [[passed], [infra], []])
    assert.throws(
      () =>
        candidateReproduction({
          base: 'base',
          changes,
          targets: [spec],
          initialResults,
        }),
      ReproductionFailure,
    );
  assert.throws(
    () =>
      candidateReproduction({
        base: 'base',
        changes,
        targets: [spec, { ...spec, title: '다른 화면' }],
        initialResults: [failed],
      }),
    ReproductionFailure,
  );
  assert.throws(
    () => candidateReproduction({ base: 'base', changes, targets: [] }),
    ReproductionFailure,
  );
});

test('복구 시 실패한 검사나 브라우저 사례를 먼저 다시 실행한다', () => {
  const cases = [
    [new ValidationFailure(21), { stages: ['typecheck'], targets: [] }],
    [
      new ValidationFailure(26, '', undefined, [failed]),
      { stages: ['typecheck', 'build', 'test:e2e'], targets: [spec] },
    ],
  ];
  for (const [error, options] of cases)
    retryValidationStage('candidate', error, (head, actual) => {
      assert.equal(head, 'candidate');
      assert.deepEqual(actual, options);
    });
});

test('같은 기준 브라우저 오류만 환경 중단으로 기록한다', () => {
  const error = new ValidationFailure(26, '', undefined, [failed]);
  assert.throws(
    () =>
      confirmBaselineFailure(error, 'base', [], [], (head, targets) => {
        assert.equal(head, 'base');
        assert.deepEqual(targets, [spec]);
        return [failed];
      }),
    BaselineFailure,
  );
  confirmBaselineFailure(error, 'base', [], [], () => [
    {
      ...failed,
      errors: [failed.errors[0].replace('Received: 10', 'Received: 11')],
    },
  ]);
  for (const [changes, targets] of [
    [[{ path: spec.file }], []],
    [[], [spec]],
  ])
    confirmBaselineFailure(error, 'base', changes, targets, () =>
      assert.fail('변경된 재현 검사는 환경 오류로 분류하지 않습니다.'),
    );
});

test('브라우저 테스트를 바꾼 후보는 해당 spec만 먼저 검사한다', async () => {
  const { changedSpecTargets, precheckChangedSpecs } =
    await import('./validation.mjs');
  const changes = [
    { path: 'tests/editor.spec.ts', text: 'changed' },
    { path: 'tests/new.spec.ts', text: 'added' },
    { path: 'tests/removed.spec.ts', text: null },
    { path: 'tests/exampleFixture.ts', text: 'support' },
    { path: 'src/app/App.tsx', text: 'product' },
  ];
  assert.deepEqual(changedSpecTargets(changes), [
    { file: 'tests/editor.spec.ts' },
    { file: 'tests/new.spec.ts' },
  ]);

  const calls = [];
  assert.equal(
    precheckChangedSpecs('head', changes, (head, options) =>
      calls.push({ head, ...options }),
    ),
    true,
  );
  assert.deepEqual(calls, [
    {
      head: 'head',
      stages: ['typecheck', 'build', 'test:e2e'],
      targets: [
        { file: 'tests/editor.spec.ts' },
        { file: 'tests/new.spec.ts' },
      ],
    },
  ]);

  // Candidates without browser spec edits go straight to the full check.
  assert.equal(
    precheckChangedSpecs('head', changes.slice(2), () => {
      throw new Error('should not run');
    }),
    false,
  );

  const failure = new Error('spec failed');
  assert.throws(
    () =>
      precheckChangedSpecs('head', changes, () => {
        throw failure;
      }),
    (error) => error === failure,
  );
});
