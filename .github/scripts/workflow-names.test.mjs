import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { requiredCheck } from './ai-development/config.mjs';

const read = (path) => readFileSync(path, 'utf8');

// docs/ai-development.md의 "자동화 식별자 이름" 표를 읽습니다.
function documentedNames() {
  const section = read('docs/ai-development.md')
    .split('### 자동화 식별자 이름')[1]
    .split('\n### ')[0];
  return section
    .split('\n')
    .filter((line) => /^\| (필수 검사|워크플로) +\|/.test(line))
    .map((line) => {
      const [kind, name, definition, reference] = line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim());
      const paths = (text) => [...text.matchAll(/`(\.github\/[^`]+)`/g)];
      return {
        kind,
        name: name.replaceAll('`', ''),
        definition: paths(definition).map(([, path]) => path),
        references: paths(reference).map(([, path]) => path),
      };
    });
}

function workflowName(path) {
  return /^name: (.+)$/m.exec(read(path))[1].trim();
}

function workflowRunTargets(path) {
  const match = /workflow_run:\n\s+workflows: \[([^\]]+)\]/.exec(read(path));
  return match
    ? match[1]
        .split(',')
        .map((name) => name.trim().replace(/^(['"])(.*)\1$/, '$2'))
    : [];
}

test('필수 검사 이름이 Job·Ruleset·실행기 설정·AGENTS.md에서 일치한다', () => {
  const [check, ...others] = documentedNames().filter(
    ({ kind }) => kind === '필수 검사',
  );
  assert.equal(others.length, 0);
  assert.equal(check.name, requiredCheck);

  const ci = read('.github/workflows/ci.yml');
  const job = /^ {2}verify:\n(?: {4}#.*\n)* {4}name: (.+)$/m.exec(ci);
  assert.equal(job?.[1].trim(), requiredCheck);

  const ruleset = JSON.parse(read('.github/rulesets/main.json'));
  const contexts = ruleset.rules
    .filter(({ type }) => type === 'required_status_checks')
    .flatMap(({ parameters }) => parameters.required_status_checks)
    .map(({ context }) => context);
  assert.deepEqual(contexts, [requiredCheck]);

  assert.match(
    read('AGENTS.md'),
    new RegExp(`필수 검사 이름은 \`${requiredCheck}\``),
  );
});

test('workflow_run이 참조하는 워크플로 이름이 목록과 정의에서 일치한다', () => {
  const workflows = documentedNames().filter(({ kind }) => kind === '워크플로');
  assert(workflows.length > 0);
  const listed = new Set();
  for (const { name, definition, references } of workflows) {
    assert.equal(definition.length, 1);
    assert.equal(workflowName(definition[0]), name);
    assert(references.length > 0);
    for (const path of references) {
      assert(workflowRunTargets(path).includes(name), `${path}: ${name}`);
      listed.add(`${path}:${name}`);
    }
  }
  // 목록에 없는 workflow_run 대상이 생기지 않았는지 확인합니다.
  const paths = readdirSync('.github/workflows')
    .filter((file) => file.endsWith('.yml'))
    .map((file) => `.github/workflows/${file}`);
  for (const path of paths)
    for (const name of workflowRunTargets(path))
      assert(listed.has(`${path}:${name}`), `${path}: ${name}`);
});
