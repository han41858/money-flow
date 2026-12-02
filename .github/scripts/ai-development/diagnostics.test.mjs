import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stages } from '../verification.mjs';
import { diagnosticLocations, diagnosticPath } from './diagnostics.mjs';
import { capturePullDescription } from './handoff.mjs';
import {
  ReproductionFailure,
  ValidationFailure,
  validationProgress,
} from './validation.mjs';

test('보완 계획과 무관하게 처음 제출한 전체 변경 제목과 설명을 유지한다', () => {
  const original = capturePullDescription(undefined, {
    title: '🎨 목록: 썸네일 카드 표시',
    summary: '저장된 썸네일을 카드에 표시합니다.',
  });
  assert.deepEqual(
    capturePullDescription(original, {
      title: '🐛 테스트: TextDecoder 가져오기',
      summary: '린트 오류를 수정합니다.',
    }),
    {
      title: '🎨 목록: 썸네일 카드 표시',
      summary: '저장된 썸네일을 카드에 표시합니다.',
    },
  );
});

test('기준 재현 실패에는 명령과 안전한 진단만 표시한다', () => {
  const failure = new ValidationFailure(
    stages.indexOf('typecheck') + 20,
    'tests/cloudStorageFixture.ts(11,11): error TS2305: fixture secret=token_example\n' +
      '/runner/private/credential.ts(8,1): error TS2307: /runner/private/token_example',
  );
  const published = validationProgress(
    new ReproductionFailure('기준 버전 검사 실패', failure),
  );
  assert.match(published, /기준 버전 재현 · `pnpm typecheck`/);
  assert.match(
    published,
    /tests\/cloudStorageFixture\.ts:11 · TS2305 모듈에 지정된 내보내기가 없습니다/,
  );
  assert.doesNotMatch(published, /token_example|\/runner\/private/);
  assert.match(validationProgress(failure), /후보 격리 검사/);
});

test('진단 경로와 줄 수를 제한하고 로그 본문을 복사하지 않는다', () => {
  assert.equal(diagnosticPath('../tests/private.ts'), undefined);
  assert.equal(diagnosticPath('/home/user/tests/private.ts'), undefined);
  assert.equal(diagnosticPath('tests/fixture.ts'), 'tests/fixture.ts');
  const lines = [
    '[warn] tests/fixture.ts',
    '/app/src/component.tsx',
    '  3:4  error  secret=token_example  no-undef',
    ...Array.from(
      { length: 5 },
      (_, i) => `tests/a${i}.ts(1,2): error TS2307: private`,
    ),
  ];
  const locations = diagnosticLocations(lines.join('\n'));
  assert.equal(locations.length, 4);
  assert.match(locations[0], /포맷 불일치/);
  assert.match(locations[1], /src\/component\.tsx:3 · ESLint no-undef/);
  assert.doesNotMatch(locations.join('\n'), /token_example|private/);
});
