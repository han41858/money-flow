const label = 'preview';
export const previewEnvironment = 'Preview';
export const previewDescription = 'Money Flow label-gated Vercel preview';

const vercelHostname = /^[a-z0-9-]+\.vercel\.app$/i;

export function confirmedVercelUrl(deployment, { projectId, repoId, sha }) {
  if (
    deployment.readyState !== 'READY' ||
    (deployment.target != null && deployment.target !== 'preview') ||
    deployment.projectId !== projectId ||
    deployment.gitSource?.type !== 'github' ||
    String(deployment.gitSource.repoId) !== String(repoId) ||
    deployment.gitSource.sha !== sha ||
    typeof deployment.url !== 'string' ||
    !vercelHostname.test(deployment.url)
  ) {
    throw new Error(
      'Vercel preview does not match the expected project and commit.',
    );
  }
  return new URL(`https://${deployment.url}`).href;
}

export async function publishedPreview(github, repo, sha, projectId) {
  const deployments = await github.paginate(github.rest.repos.listDeployments, {
    ...repo,
    sha,
    environment: previewEnvironment,
  });
  const deployment = deployments.find(
    (item) =>
      item.sha === sha &&
      item.environment === previewEnvironment &&
      item.description === previewDescription &&
      item.creator?.login === 'github-actions[bot]' &&
      item.payload?.vercelProjectId === projectId,
  );
  if (!deployment) return null;

  const {
    data: [status],
  } = await github.rest.repos.listDeploymentStatuses({
    ...repo,
    deployment_id: deployment.id,
    per_page: 1,
  });
  if (
    status?.state !== 'success' ||
    status.creator?.login !== 'github-actions[bot]' ||
    !status.environment_url
  )
    return null;

  const url = URL.parse(status.environment_url);
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    !vercelHostname.test(url.hostname)
  )
    return null;
  return url.href;
}

const linkedPulls =
  'query($owner: String!, $repo: String!, $number: Int!, $cursor: String) { repository(owner: $owner, name: $repo) { issue(number: $number) { closedByPullRequestsReferences(first: 50, after: $cursor) { nodes { number repository { nameWithOwner } } pageInfo { hasNextPage endCursor } } } } }';
const closingIssues =
  'query($owner: String!, $repo: String!, $number: Int!, $cursor: String) { repository(owner: $owner, name: $repo) { pullRequest(number: $number) { closingIssuesReferences(first: 50, after: $cursor) { nodes { labels(first: 100) { nodes { name } } } pageInfo { hasNextPage endCursor } } } } }';

async function* pages(github, owner, repo, query, number, connection) {
  let cursor = null;
  do {
    const { repository } = await github.graphql(query, {
      owner,
      repo,
      number,
      cursor,
    });
    const page = connection(repository);
    if (!page) return;
    yield page.nodes.filter(Boolean);
    cursor = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (cursor);
}

export async function eligiblePreview(
  github,
  { owner, repo },
  number,
  expectedSha,
) {
  const { data: pr } = await github.rest.pulls.get({
    owner,
    repo,
    pull_number: number,
  });
  if (
    pr.state !== 'open' ||
    pr.head.repo?.full_name !== `${owner}/${repo}` ||
    pr.head.ref === 'main' ||
    (expectedSha && pr.head.sha !== expectedSha)
  )
    return null;
  if (pr.labels.some(({ name }) => name === label)) return pr;
  for await (const issues of pages(
    github,
    owner,
    repo,
    closingIssues,
    number,
    (repository) => repository.pullRequest?.closingIssuesReferences,
  )) {
    if (
      issues.some((issue) =>
        issue.labels?.nodes.some(({ name }) => name === label),
      )
    )
      return pr;
  }
  return null;
}

export async function previewCandidates(github, context) {
  const { owner, repo } = context.repo;
  const { workflow_run: run, issue } = context.payload;
  // Pull request number to the HEAD that requested the preview, if any.
  const candidates = new Map();
  if (run) {
    for (const pull of run.pull_requests ?? [])
      candidates.set(pull.number, run.head_sha);
  } else {
    for await (const prs of pages(
      github,
      owner,
      repo,
      linkedPulls,
      issue.number,
      (repository) => repository.issue?.closedByPullRequestsReferences,
    )) {
      for (const pr of prs)
        if (pr.repository.nameWithOwner === `${owner}/${repo}`)
          candidates.set(pr.number, undefined);
    }
  }
  const result = [];
  for (const [number, sha] of candidates) {
    const pr = await eligiblePreview(github, context.repo, number, sha);
    if (pr) result.push({ number, sha: pr.head.sha });
  }
  return result;
}

// VERCEL_TOKEN이 접근할 수 있는 개인·팀 범위에서 이 저장소에 연결된 프로젝트를 찾습니다.
// api(path, teamId)는 프로젝트나 범위에 접근할 수 없으면 null을 반환합니다.
export async function findVercelProject(api, name, repoId) {
  const path = `/v9/projects/${encodeURIComponent(name)}`;
  const linked = (project) =>
    typeof project?.id === 'string' &&
    project.id.startsWith('prj_') &&
    project.link?.type === 'github' &&
    String(project.link.repoId) === String(repoId);

  const personal = await api(path, null);
  if (linked(personal)) return { project: personal, teamId: null };

  const { teams = [] } = (await api('/v2/teams?limit=100', null)) ?? {};
  for (const team of teams) {
    const project = await api(path, team.id);
    if (linked(project)) return { project, teamId: team.id };
  }
  throw new Error(
    `VERCEL_TOKEN can access no Vercel project named ${name} linked to this repository.`,
  );
}
