import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  confirmedVercelUrl,
  eligiblePreview,
  findVercelProject,
  previewCandidates,
  publishedPreview,
  previewDescription,
  previewEnvironment,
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

test('현재 HEAD의 Money Flow Deployment 최신 성공 상태만 프리뷰로 재사용한다', async () => {
  const deployment = {
    id: 3,
    creator: { login: 'github-actions[bot]' },
    payload: { vercelProjectId: 'prj_flow' },
    sha: 'current',
    description: previewDescription,
    environment: previewEnvironment,
  };
  const url = 'https://money-flow-preview.vercel.app/';
  let deployments = [
    { ...deployment, id: 1, sha: 'obsolete' },
    { ...deployment, id: 2, environment: 'Production' },
    { ...deployment, id: 5, payload: { vercelProjectId: 'prj_other' } },
    { ...deployment, id: 6, creator: { login: 'someone' } },
  ];
  let status;
  const github = {
    paginate: async (_, query) => {
      assert.deepEqual(query, {
        ...repo,
        environment: previewEnvironment,
        sha: 'current',
      });
      return deployments;
    },
    rest: {
      repos: {
        listDeployments: () => {},
        listDeploymentStatuses: async ({ deployment_id }) => {
          assert.equal(deployment_id, 3);
          return {
            data: status
              ? [
                  status,
                  {
                    state: 'success',
                    creator: deployment.creator,
                    environment_url: url,
                  },
                ]
              : [],
          };
        },
      },
    },
  };

  assert.equal(
    await publishedPreview(github, repo, 'current', 'prj_flow'),
    null,
  );
  deployments = [deployment, ...deployments];
  assert.equal(
    await publishedPreview(github, repo, 'current', 'prj_flow'),
    null,
  );
  status = { state: 'failure' };
  assert.equal(
    await publishedPreview(github, repo, 'current', 'prj_flow'),
    null,
  );
  status = {
    state: 'success',
    creator: deployment.creator,
    environment_url: 'http://example.com/',
  };
  assert.equal(
    await publishedPreview(github, repo, 'current', 'prj_flow'),
    null,
  );
  status.environment_url = url;
  assert.equal(
    await publishedPreview(github, repo, 'current', 'prj_flow'),
    url,
  );

  // A failed redeployment of this HEAD supersedes its earlier success.
  const newer = { ...deployment, id: 4 };
  deployments = [newer, deployment];
  const checked = [];
  github.rest.repos.listDeploymentStatuses = async ({ deployment_id }) => {
    checked.push(deployment_id);
    return {
      data: [
        deployment_id === newer.id
          ? { state: 'failure' }
          : {
              state: 'success',
              creator: deployment.creator,
              environment_url: url,
            },
      ],
    };
  };
  assert.equal(
    await publishedPreview(github, repo, 'current', 'prj_flow'),
    null,
  );
  assert.deepEqual(checked, [newer.id]);
});

test('Vercel의 성공 응답이 프로젝트, 저장소, 커밋과 프리뷰 유형에 일치해야 한다', () => {
  const expected = { projectId: 'prj_flow', repoId: 42, sha: 'current' };
  const ready = {
    projectId: 'prj_flow',
    target: null,
    readyState: 'READY',
    gitSource: { type: 'github', repoId: 42, sha: 'current' },
    url: 'money-flow-abcdef-owner.vercel.app',
  };
  assert.equal(
    confirmedVercelUrl(ready, expected),
    'https://money-flow-abcdef-owner.vercel.app/',
  );
  for (const mismatch of [
    { projectId: 'prj_other' },
    { target: 'production' },
    { readyState: 'BUILDING' },
    { gitSource: { ...ready.gitSource, repoId: 43 } },
    { gitSource: { ...ready.gitSource, sha: 'previous' } },
    { url: 'money-flow.vercel.app.example.com' },
    { url: 'money-flow.vercel.app/path' },
  ]) {
    assert.throws(
      () => confirmedVercelUrl({ ...ready, ...mismatch }, expected),
      /does not match/,
    );
  }
});
