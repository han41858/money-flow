import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { approvalLabels } from './config.mjs';
import {
  currentCompletionCI,
  mergedIntoMain,
  readyToComplete,
} from './completion.mjs';
import {
  assertPull,
  authorized,
  baseBranch,
  createGitHub,
  fingerprint,
  repository,
} from './github.mjs';

export const recoveryLimit = 2;
const workflow = '/actions/workflows/ai-development.yml';
const sha = /^[a-f0-9]{40}$/;
const eligibleStatuses = new Set(['waiting_ci', 'merged']);

// Read-only checks. The existing serialized completion job repeats all of
// these and uses its normal protection, guard and exact-HEAD merge path.
export async function recoveryStatus(gh, issue, state) {
  if (
    issue.pull_request ||
    !state ||
    state.issue !== issue.number ||
    !eligibleStatuses.has(state.status) ||
    !readyToComplete(state) ||
    state.pr < 1 ||
    !state.published ||
    !Number.isSafeInteger(state.approval) ||
    state.approval < 1 ||
    !Number.isSafeInteger(state.run) ||
    state.run < 1 ||
    state.observedHead ||
    !sha.test(state.head ?? '') ||
    !sha.test(state.base ?? '') ||
    state.branch !== `ai/issue-${issue.number}` ||
    !Number.isSafeInteger(state.reconcileAttempts ?? 0) ||
    (state.reconcileAttempts ?? 0) < 0 ||
    (state.reconcileAttempts ?? 0) >= recoveryLimit ||
    !['open', 'closed'].includes(issue.state) ||
    (issue.state === 'closed' && issue.state_reason !== 'completed') ||
    !authorized({ ...issue, state: 'open' }) ||
    fingerprint(issue) !== state.issueHash
  )
    return 'skip';
  const approval = await gh.approval(issue.number);
  if (
    approval?.event !== 'labeled' ||
    approval.id !== state.approval ||
    !approval.actor?.login
  )
    return 'skip';
  await gh.assertMaintainer(approval.actor.login);
  const pull = await gh.repo(`/pulls/${state.pr}`);
  assertPull(pull, state);
  if (fingerprint(pull) !== state.pullHash) return 'skip';
  if (pull.merged) {
    if (!(await mergedIntoMain(gh, pull.merge_commit_sha))) return 'skip';
  } else if (
    issue.state !== 'open' ||
    pull.state !== 'open' ||
    state.status === 'merged' ||
    (await gh.ref(state.branch)) !== state.head
  ) {
    return 'skip';
  }
  if (!(await currentCompletionCI(gh, state))?.passed) return 'skip';
  if (!pull.merged && (await gh.ref(baseBranch)) !== state.base)
    return 'base_changed';
  return 'ready';
}

export const recoveryBaseChangedMessage =
  '독립 대조 뒤 main이 변경되어 누락된 완료 처리를 중단했습니다. ' +
  '이 복구 경로는 모델 호출과 기준 갱신을 하지 않으므로 다음 예약 대조에서도 다시 요청하지 않습니다. ' +
  '저장소 관리자가 main의 **AI 자동 개발**을 이 이슈 번호와 `phase: complete`로 실행하면 ' +
  '기존 완료 단계가 최신 main 반영·재검증 뒤 병합과 이슈 종료를 이어갑니다.';

function recordRecoveryBaseChanged(gh, state) {
  return gh.record(
    state,
    state.status,
    recoveryBaseChangedMessage,
    state.code,
    { cause: 'base_changed' },
  );
}

export async function recheckRecovery(gh, issue, state) {
  const status = await recoveryStatus(gh, issue, state);
  if (status === 'base_changed') await recordRecoveryBaseChanged(gh, state);
  return status;
}

// Runs the existing completion once. A base change after the read-only check
// is recorded on the issue with the manual resume path instead of refreshing.
export async function runRecovery({ gh, state, complete, baseChanged }) {
  try {
    return { completed: await complete() };
  } catch (error) {
    if (!baseChanged(error)) throw error;
    await recordRecoveryBaseChanged(gh, state);
    return { baseChanged: true };
  }
}

export function relatedRun(run, issue) {
  if (
    run.head_repository?.full_name !== repository ||
    run.path !== '.github/workflows/ai-development.yml'
  )
    return false;
  const title = run.display_title ?? '';
  return (
    (run.head_branch === baseBranch &&
      /이슈 #([1-9]\d*)\b/.exec(title)?.[1] === String(issue)) ||
    (run.event === 'workflow_run' &&
      (run.head_branch === `ai/issue-${issue}` ||
        title.endsWith(`ai/issue-${issue}`)))
  );
}

export function mayDispatch(runs, issue, now, checkpoint, attempts = 0) {
  const related = runs.filter((run) => relatedRun(run, issue));
  if (
    related.some(
      (run) =>
        run.status !== 'completed' ||
        !Number.isFinite(Date.parse(run.created_at)) ||
        Date.parse(run.created_at) > now - 180_000,
    )
  )
    return false;
  // Count unstarted/failed dispatches too. Executed recovery attempts are
  // additionally persisted in the issue state by the receiving job.
  const unrecorded = related.filter(
    (run) =>
      run.event === 'workflow_dispatch' &&
      run.display_title?.includes('누락된 완료 처리') &&
      Date.parse(run.created_at) >= checkpoint,
  ).length;
  return attempts + unrecorded < recoveryLimit;
}

async function recentRuns(gh, since) {
  const runs = [];
  const ids = new Set();
  for (let page = 1; page <= 10; page++) {
    const query = new URLSearchParams({
      created: `>=${new Date(since).toISOString()}`,
      per_page: '100',
      page: String(page),
    });
    const result = await gh.repo(`${workflow}/runs?${query}`);
    if (
      !Array.isArray(result.workflow_runs) ||
      !Number.isSafeInteger(result.total_count) ||
      result.total_count > 1000
    )
      throw new Error('자동 개발 실행 목록을 완전히 확인할 수 없습니다.');
    for (const run of result.workflow_runs) {
      if (!Number.isSafeInteger(run.id) || ids.has(run.id))
        throw new Error('자동 개발 실행 목록의 페이지가 중복됩니다.');
      ids.add(run.id);
      runs.push(run);
    }
    if (result.workflow_runs.length < 100) {
      if (runs.length < result.total_count)
        throw new Error('자동 개발 실행 목록 일부가 누락되었습니다.');
      return runs;
    }
  }
  throw new Error('자동 개발 실행 조회 한도에 도달했습니다.');
}

export async function reconcile(gh, now = Date.now()) {
  const recent = new Date(now - 86_400_000).toISOString();
  const issues = (
    await Promise.all(
      approvalLabels.flatMap((label) =>
        ['state=open', `state=closed&since=${encodeURIComponent(recent)}`].map(
          (query) =>
            gh.pages(`/issues?${query}&labels=${encodeURIComponent(label)}`),
        ),
      ),
    )
  ).flat();
  let failures = 0;
  for (const issue of new Map(
    issues.map((item) => [item.number, item]),
  ).values()) {
    if (issue.pull_request) continue;
    try {
      const state = await gh.state(issue.number);
      if (!eligibleStatuses.has(state?.status)) continue;
      const checkpoint = Date.parse(state.updatedAt);
      if (!Number.isFinite(checkpoint)) continue;
      const runs = await recentRuns(gh, Math.min(checkpoint, now) - 7_200_000);
      if (
        !mayDispatch(
          runs,
          issue.number,
          now,
          checkpoint,
          state.reconcileAttempts,
        )
      )
        continue;
      if ((await recoveryStatus(gh, issue, state)) !== 'ready') continue;
      await gh.repo(`${workflow}/dispatches`, {
        method: 'POST',
        data: {
          ref: baseBranch,
          inputs: {
            issue: String(issue.number),
            phase: 'reconcile',
            expected_run: String(state.run),
            expected_head: state.head,
          },
        },
      });
      console.log(`이슈 #${issue.number} · 누락된 완료 처리 재요청`);
    } catch {
      failures++;
      console.warn(`이슈 #${issue.number} · 완료 상태 대조 실패`);
    }
  }
  if (failures) throw new Error('일부 완료 상태를 대조하지 못했습니다.');
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const env = process.env;
  if (
    env.GITHUB_REPOSITORY !== repository ||
    env.GITHUB_REF !== `refs/heads/${baseBranch}`
  )
    throw new Error('독립 대조 실행 컨텍스트를 확인하세요.');
  // No publication token or provider key is passed to this job.
  await reconcile(createGitHub({ token: env.GH_TOKEN }));
}
