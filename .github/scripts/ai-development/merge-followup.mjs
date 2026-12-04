import { appendFileSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createCompletion, mergedIntoMain } from './completion.mjs';
import { dispatchReadyDependencies } from './dependencies.mjs';
import { baseBranch, createGitHub, repository } from './github.mjs';
import { runTrigger } from './metrics.mjs';

export async function mergedPullFromRun(gh, run) {
  if (
    run?.path !== '.github/workflows/ai-merge-followup-request.yml' ||
    run.event !== 'pull_request' ||
    run.conclusion !== 'success' ||
    run.head_repository?.full_name !== repository ||
    !/^[a-f0-9]{40}$/.test(run.head_sha ?? '') ||
    !Number.isFinite(Date.parse(run.created_at))
  )
    return null;

  // Closed PR runs can have an empty pull_requests array.
  const associated = await gh.pages(`/commits/${run.head_sha}/pulls`);
  const candidates = associated.filter(
    (pull) =>
      Number.isSafeInteger(pull.number) &&
      pull.number > 0 &&
      pull.state === 'closed' &&
      pull.merged_at &&
      Date.parse(pull.merged_at) <= Date.parse(run.created_at) &&
      pull.base?.ref === baseBranch &&
      pull.base?.repo?.full_name === repository &&
      pull.head?.repo?.full_name === repository &&
      pull.head.ref === run.head_branch &&
      pull.head.sha === run.head_sha,
  );
  if (candidates.length !== 1) return null;
  const [pull] = candidates;
  return (await mergedIntoMain(gh, pull.merge_commit_sha)) ? pull : null;
}

async function main(mode, env) {
  if (
    env.GITHUB_REPOSITORY !== repository ||
    env.GITHUB_REF !== `refs/heads/${baseBranch}` ||
    env.GITHUB_EVENT_NAME !== 'workflow_run'
  )
    throw new Error('Unexpected merge follow-up context.');

  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const attempt = Number(env.GITHUB_RUN_ATTEMPT ?? 1);
  const gh = createGitHub({
    token: env.GH_TOKEN,
    runId: Number(env.GITHUB_RUN_ID),
    runAttempt: attempt,
    trigger: runTrigger(env.GITHUB_EVENT_NAME, event, mode, {
      attempt,
      triggeringActor: env.GITHUB_TRIGGERING_ACTOR,
    }),
  });
  if (mode === 'verify') {
    const pull = await mergedPullFromRun(gh, event.workflow_run);
    if (!pull) return;
    const issue = /^ai\/issue-([1-9]\d*)$/.exec(pull.head.ref)?.[1];
    appendFileSync(env.GITHUB_OUTPUT, `pr=${pull.number}\n`);
    if (Number.isSafeInteger(Number(issue)))
      appendFileSync(env.GITHUB_OUTPUT, `issue=${issue}\n`);
    return;
  }
  if (mode === 'dependencies') {
    await dispatchReadyDependencies(gh);
    return;
  }
  if (mode === 'sync') {
    const issueNumber = Number(env.FOLLOWUP_ISSUE);
    const pr = Number(env.FOLLOWUP_PR);
    if (
      !Number.isSafeInteger(issueNumber) ||
      issueNumber < 1 ||
      !Number.isSafeInteger(pr) ||
      pr < 1
    )
      throw new Error('Invalid verified issue or PR number.');
    const state = await gh.state(issueNumber);
    if (state?.pr === pr)
      await createCompletion({ gh, state, issueNumber }).syncManualMerge();
    return;
  }
  throw new Error('Unknown merge follow-up mode.');
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main(process.argv[2], process.env);
