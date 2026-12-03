import { approvalLabels } from './config.mjs';
import {
  authorized,
  baseBranch,
  fingerprint,
  repository,
  Stop,
} from './github.mjs';
import { mergedIntoDev } from './completion.mjs';

export function dependencyReferences(issue) {
  const references = new Map();
  for (const line of (issue.body ?? '').split('\n')) {
    const declaration = line.trim();
    // Recognize misspelled PR declarations before enforcing the canonical syntax.
    const kind = /^선행\s*PR(?=\s|[:：#]|$)/i.test(declaration)
      ? 'PR'
      : /^선행 (이슈)\s*:/.exec(declaration)?.[1];
    if (!kind) continue;
    const number = Number(
      /^선행 (이슈|PR)\s*:\s*#([1-9]\d*)$/.exec(declaration)?.[2],
    );
    if (!Number.isSafeInteger(number) || number === issue.number)
      throw new Stop(
        `선행 ${kind}는 자기 자신을 제외한 \`선행 ${kind}: #번호\` 형식으로 적으세요.`,
      );
    references.set(`${kind}:${number}`, { kind, number });
  }
  return [...references.values()];
}

export async function issueClosingPull(gh, dependency) {
  const { number } = dependency;
  if (dependency.pull_request) throw new Stop('선행 번호는 이슈여야 합니다.');
  if (dependency.state !== 'closed' || dependency.state_reason !== 'completed')
    return null;
  const result = await gh.call('/graphql', {
    method: 'POST',
    data: {
      query: `query ($owner: String!, $repo: String!, $number: Int!) {
        repository(owner: $owner, name: $repo) { issue(number: $number) {
          closedByPullRequestsReferences(first: 50) { nodes { number merged baseRefName mergeCommit { oid } repository { nameWithOwner } } }
        } }
      }`,
      variables: {
        owner: repository.split('/')[0],
        repo: repository.split('/')[1],
        number,
      },
    },
  });
  const pulls =
    result.data?.repository?.issue?.closedByPullRequestsReferences?.nodes;
  if (!pulls || result.errors?.length)
    throw new Stop('선행 이슈의 병합 PR을 조회할 수 없습니다.');
  for (const pull of pulls) {
    if (
      pull.merged &&
      pull.baseRefName === baseBranch &&
      pull.repository.nameWithOwner === repository &&
      (await mergedIntoDev(gh, pull.mergeCommit?.oid))
    )
      return pull;
  }
  return null;
}

async function pullMergedInDev(gh, number) {
  let pull;
  try {
    pull = await gh.repo(`/pulls/${number}`);
  } catch (error) {
    if (error.status === 404)
      throw new Stop(`이 저장소에서 선행 PR #${number}을 찾을 수 없습니다.`);
    throw error;
  }
  if (
    !pull.merged ||
    pull.base?.ref !== baseBranch ||
    pull.base.repo?.full_name !== repository
  )
    return false;

  try {
    return await mergedIntoDev(gh, pull.merge_commit_sha);
  } catch (error) {
    // A merged commit can become unreachable from dev after a history rewrite.
    if (error.status === 404) return false;
    throw error;
  }
}

export async function pendingDependencies(
  gh,
  issue,
  references = dependencyReferences(issue),
) {
  const pending = [];
  for (const reference of references) {
    const { kind, number } = reference;
    const ready =
      kind === '이슈'
        ? await issueClosingPull(gh, {
            ...(await gh.repo(`/issues/${number}`)),
            number,
          })
        : await pullMergedInDev(gh, number);
    if (!ready) pending.push(reference);
  }
  return pending;
}

export function canResumeDependency(state, issue, approval) {
  return (
    state?.status === 'waiting_dependency' &&
    authorized(issue) &&
    state.issueHash === fingerprint(issue) &&
    !state.pr &&
    !state.published &&
    approval?.event === 'labeled' &&
    approval.id === state.approval &&
    Boolean(approval.actor?.login)
  );
}

export function dependencyRetry(state, devMoved) {
  const prior = state.dependencyRetries ?? 0;
  if (devMoved && prior < 2) {
    state.dependencyRetries = prior + 1;
    return { status: 'waiting_dependency', code: 'dependency_dev_moved' };
  }
  return { status: 'needs_human', code: 'dependency_blocked' };
}

export function dependencyScan(eventName, event, { completed, waiting }) {
  if (event.repository?.full_name !== repository) return null;
  const completedIssue = Number(completed);
  const waitingIssue = Number(waiting);
  if (Number.isSafeInteger(completedIssue) && completedIssue > 0)
    return { completed: completedIssue };
  if (Number.isSafeInteger(waitingIssue) && waitingIssue > 0)
    return { waiting: waitingIssue };
  if (eventName === 'schedule') return {};
  if (
    eventName === 'issues' &&
    event.action === 'closed' &&
    !event.issue?.pull_request &&
    event.issue?.state_reason === 'completed' &&
    Number.isSafeInteger(event.issue.number) &&
    event.issue.number > 0
  )
    return { completed: event.issue.number };
  if (
    eventName === 'pull_request_target' &&
    event.action === 'closed' &&
    event.pull_request?.merged &&
    event.pull_request.base.ref === baseBranch
  )
    return {};
  return null;
}

export async function dispatchReadyDependencies(
  gh,
  { completed, waiting } = {},
) {
  const issues = waiting
    ? [await gh.repo(`/issues/${waiting}`)]
    : (
        await Promise.all(
          approvalLabels.map((label) =>
            gh.pages(`/issues?state=open&labels=${encodeURIComponent(label)}`),
          ),
        )
      ).flat();
  for (const issue of new Map(
    issues.map((item) => [item.number, item]),
  ).values()) {
    if (issue.pull_request || !authorized(issue)) continue;
    try {
      const dependencies = dependencyReferences(issue);
      if (
        !dependencies.length ||
        (completed &&
          !dependencies.some(
            ({ kind, number }) => kind === '이슈' && number === completed,
          ))
      )
        continue;
      const state = await gh.state(issue.number);
      if (state?.status !== 'waiting_dependency') continue;
      const approval = await gh.approval(issue.number);
      if (!canResumeDependency(state, issue, approval)) continue;
      await gh.assertMaintainer(approval.actor.login);
      if ((await pendingDependencies(gh, issue, dependencies)).length) continue;
      await gh.repo('/actions/workflows/ai-development.yml/dispatches', {
        method: 'POST',
        data: {
          ref: baseBranch,
          inputs: { issue: String(issue.number), phase: 'dependency' },
        },
      });
    } catch (error) {
      console.warn(
        `이슈 #${issue.number}의 선행 작업을 확인하지 못했습니다. (${error.status ?? 'validation'})`,
      );
    }
  }
}
