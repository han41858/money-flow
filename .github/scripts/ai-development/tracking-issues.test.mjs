import assert from 'node:assert/strict';
import { test } from 'node:test';
import { repository } from './github.mjs';
import {
  closeTrackingIssue,
  findTrackingParent,
  trackingChild,
} from './tracking-issues.mjs';

const repositoryUrl = `https://api.github.com/repos/${repository}`;
const child = {
  number: 141,
  state: 'closed',
  state_reason: 'completed',
  repository_url: repositoryUrl,
};
const parent = {
  number: 140,
  state: 'open',
  repository_url: repositoryUrl,
  sub_issues_summary: { total: 2, completed: 2 },
};

function fakeGitHub() {
  const data = {
    child,
    parent,
    children: [child, { ...child, number: 143 }],
  };
  const writes = [];
  const gh = {
    async repo(path, request) {
      if (path === '/issues/141') return data.child;
      if (path === '/issues/141/parent') {
        if (!data.parent) throw Object.assign(new Error(), { status: 404 });
        return data.parent;
      }
      assert.equal(path, '/issues/140');
      if (!request) return data.parent;
      assert.deepEqual(request, {
        method: 'PATCH',
        data: { state: 'closed', state_reason: 'completed' },
      });
      data.parent = { ...data.parent, ...request.data };
      writes.push('close');
      return data.parent;
    },
    async pages(path) {
      assert.equal(path, '/issues/140/sub_issues');
      return data.children;
    },
    async comment(number, body) {
      assert.equal(number, 140);
      assert.match(body, /직접 하위 이슈 2개가 모두 완료/);
      writes.push('comment');
    },
  };
  return { gh, data, writes };
}

test('수동 종료와 자동 완료에서만 하위 이슈 번호를 선택한다', () => {
  const event = { repository: { full_name: repository } };
  assert.equal(
    trackingChild('issues', { ...event, action: 'closed', issue: child }),
    141,
  );
  assert.equal(trackingChild('workflow_run', event, '141'), 141);
  assert.equal(trackingChild('workflow_dispatch', event, '141'), 141);
  assert.equal(trackingChild('workflow_run', event, ''), null);
  assert.equal(
    trackingChild('issues', { ...event, action: 'reopened', issue: child }),
    null,
  );
  assert.equal(
    trackingChild('issues', {
      ...event,
      action: 'closed',
      issue: { ...child, state_reason: 'not_planned' },
    }),
    null,
  );
  assert.equal(
    trackingChild(
      'workflow_run',
      { repository: { full_name: 'elsewhere/project' } },
      '141',
    ),
    null,
  );
});

test('직접 상위 이슈가 현재 저장소에서 닫힘 대상인지 확인한다', async () => {
  const { gh, data } = fakeGitHub();
  assert.equal(await findTrackingParent(gh, 141), 140);
  for (const tracked of [
    null,
    {
      ...parent,
      repository_url: 'https://api.github.com/repos/elsewhere/project',
    },
    { ...parent, state: 'closed' },
  ]) {
    data.parent = tracked;
    assert.equal(await findTrackingParent(gh, 141), null);
  }
  data.parent = parent;
  data.child = { ...child, state: 'open' };
  assert.equal(await findTrackingParent(gh, 141), null);
});

test('직접 하위 이슈가 모두 완료되면 라벨 없이 상위 이슈를 한 번만 닫는다', async () => {
  const { gh, data, writes } = fakeGitHub();
  assert.equal(await closeTrackingIssue(gh, 141, 140), true);
  assert.equal(await closeTrackingIssue(gh, 141, 140), false);
  data.child = { ...child, state: 'open' };
  assert.equal(await closeTrackingIssue(gh, 141, 140), false);
  assert.deepEqual(writes, ['close', 'comment']);
});

test('관계 또는 완료 조건이 바뀌면 상위 이슈를 닫지 않는다', async () => {
  for (const overrides of [
    { children: [] },
    { children: [child] },
    {
      children: [
        { ...child, number: 142 },
        { ...child, number: 143 },
      ],
    },
    { children: [child, { ...child, number: 143, state: 'open' }] },
    {
      children: [child, { ...child, number: 143, state_reason: 'not_planned' }],
    },
  ]) {
    const { gh, data, writes } = fakeGitHub();
    Object.assign(data, overrides);
    assert.equal(await closeTrackingIssue(gh, 141, 140), false);
    assert.deepEqual(writes, []);
  }

  const { gh, data, writes } = fakeGitHub();
  const pages = gh.pages;
  gh.pages = async (path) => {
    data.parent = { ...parent, sub_issues_summary: { total: 2, completed: 1 } };
    return pages(path);
  };
  assert.equal(await closeTrackingIssue(gh, 141, 140), false);
  assert.deepEqual(writes, []);
});

test('공통 엔진의 기본 브랜치 완료 실행에서 하위 이슈를 찾는다', () => {
  const run = {
    path: '.github/workflows/ai-development.yml',
    head_branch: 'main',
    head_repository: { full_name: repository },
    conclusion: 'success',
    display_title: 'AI 자동 개발 · 이슈 #141',
  };
  const event = { repository: { full_name: repository } };
  assert.equal(
    trackingChild('workflow_run', { ...event, workflow_run: run }),
    141,
  );
  for (const change of [
    { path: '.github/workflows/ci.yml' },
    { head_branch: 'work' },
    { conclusion: 'failure' },
    { display_title: '이슈 #141' },
  ]) {
    assert.equal(
      trackingChild('workflow_run', {
        ...event,
        workflow_run: { ...run, ...change },
      }),
      null,
    );
  }
});

test('순차 상위 이슈 종료는 공통 엔진에 맡긴다', async () => {
  const { gh, data, writes } = fakeGitHub();
  data.parent = { ...parent, labels: [{ name: 'ai:sequential' }] };
  assert.equal(await findTrackingParent(gh, 141), null);
  assert.equal(await closeTrackingIssue(gh, 141, 140), false);
  assert.deepEqual(writes, []);
});
