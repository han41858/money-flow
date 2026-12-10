import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  eligiblePreview,
  findVercelProject,
  previewCandidates,
} from './vercel-preview.mjs';

const repo = { owner: 'owner', repo: 'project' };
const head = {
  sha: 'current',
  ref: 'feature',
  repo: { full_name: 'owner/project' },
};
const pr = { state: 'open', head, labels: [] };
const page = (nodes, next = null) => ({
  nodes,
  pageInfo: { hasNextPage: Boolean(next), endCursor: next },
});

test('프리뷰 라벨을 직접 단 같은 저장소의 현재 PR만 배포할 수 있다', async () => {
  const data = { ...pr, labels: [{ name: 'preview' }] };
  const github = { rest: { pulls: { get: async () => ({ data }) } } };
  assert.equal(await eligiblePreview(github, repo, 3, 'current'), data);
  assert.equal(await eligiblePreview(github, repo, 3, 'obsolete'), null);
  data.head = { ...head, ref: 'main' };
  assert.equal(await eligiblePreview(github, repo, 3), null);
  data.head = { ...head, repo: { full_name: 'fork/project' } };
  assert.equal(await eligiblePreview(github, repo, 3), null);
});

test('이슈 라벨의 연결 PR과 그 PR의 닫는 이슈를 중복 없이 확인한다', async () => {
  const sameRepo = {
    number: 3,
    repository: { nameWithOwner: 'owner/project' },
  };
  let reads = 0;
  let labeled = true;
  const github = {
    rest: {
      pulls: {
        get: async () => {
          reads++;
          return { data: pr };
        },
      },
    },
    graphql: async (_, { number, cursor }) => ({
      repository:
        number === 10
          ? {
              issue: {
                closedByPullRequestsReferences: cursor
                  ? page([sameRepo])
                  : page(
                      [
                        sameRepo,
                        {
                          number: 4,
                          repository: { nameWithOwner: 'fork/project' },
                        },
                      ],
                      'next',
                    ),
              },
            }
          : {
              pullRequest: {
                closingIssuesReferences: cursor
                  ? page([
                      null,
                      {
                        labels: { nodes: labeled ? [{ name: 'preview' }] : [] },
                      },
                    ])
                  : page([], 'next'),
              },
            },
    }),
  };
  assert.deepEqual(
    await previewCandidates(github, {
      repo,
      payload: { issue: { number: 10 } },
    }),
    [{ number: 3, sha: 'current' }],
  );
  assert.equal(reads, 1);
  labeled = false;
  assert.equal(await eligiblePreview(github, repo, 3, 'current'), null);
});

test('프리뷰 요청 실행이 끝나면 그 HEAD의 같은 저장소 PR만 다시 확인한다', async () => {
  const data = { ...pr, labels: [{ name: 'preview' }] };
  const github = {
    rest: { pulls: { get: async () => ({ data }) } },
    graphql: async () => ({
      repository: { pullRequest: { closingIssuesReferences: page([]) } },
    }),
  };
  const context = (headSha, pulls) => ({
    repo,
    payload: {
      workflow_run: { head_sha: headSha, pull_requests: pulls },
    },
  });
  assert.deepEqual(
    await previewCandidates(github, context('current', [{ number: 3 }])),
    [{ number: 3, sha: 'current' }],
  );
  // A newer push replaced the HEAD that requested this run.
  assert.deepEqual(
    await previewCandidates(github, context('obsolete', [{ number: 3 }])),
    [],
  );
  // Fork pull requests are not listed on the run.
  assert.deepEqual(await previewCandidates(github, context('current', [])), []);
  data.labels = [];
  assert.deepEqual(
    await previewCandidates(github, context('current', [{ number: 3 }])),
    [],
  );
});

test('VERCEL_TOKEN이 접근할 수 있는 범위에서 저장소에 연결된 프로젝트를 찾는다', async () => {
  const project = (repoId) => ({
    id: 'prj_' + repoId,
    name: 'money-flow',
    link: { type: 'github', repoId },
  });
  const calls = [];
  const scopes = {
    '': null,
    team_other: project(9),
    team_owner: project(42),
  };
  const api = async (path, teamId) => {
    calls.push([path, teamId]);
    if (path.startsWith('/v2/teams'))
      return { teams: [{ id: 'team_other' }, { id: 'team_owner' }] };
    return scopes[teamId ?? ''];
  };
  assert.deepEqual(await findVercelProject(api, 'money-flow', 42), {
    project: project(42),
    teamId: 'team_owner',
  });
  assert.deepEqual(calls, [
    ['/v9/projects/money-flow', null],
    ['/v2/teams?limit=100', null],
    ['/v9/projects/money-flow', 'team_other'],
    ['/v9/projects/money-flow', 'team_owner'],
  ]);

  const personal = async (path) =>
    path.startsWith('/v9/') ? project(42) : assert.fail('팀을 조회하지 않음');
  assert.equal(
    (await findVercelProject(personal, 'money-flow', 42)).teamId,
    null,
  );

  await assert.rejects(
    findVercelProject(async () => null, 'money-flow', 42),
    /linked to this repository/,
  );
});
