import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { progressHistory } from './progress.mjs';

// Analysis-only causes. `code` keeps driving restart and resume rules, so a
// cause never changes control flow; it only separates stops that share a code.
export function failureCause(error, message, baseChanged = false) {
  if (error?.transport) return 'github_transport';
  if (baseChanged) return 'base_changed';
  if (/^(?:Codex|Claude) API /.test(message ?? '')) return 'provider_error';
  return undefined;
}

const actorType = (login, type) =>
  type === 'Bot' || login?.endsWith('[bot]') ? 'bot' : 'human';

// `event` and `sender` describe the original trigger. A re-run keeps both, so
// the attempt number and the account that requested this attempt are stored too.
export function runTrigger(
  eventName,
  event,
  mode,
  { attempt = 1, triggeringActor } = {},
) {
  if (!eventName) return undefined;
  const sender = event?.sender;
  return {
    event: eventName,
    actor: actorType(sender?.login, sender?.type),
    phase: event?.inputs?.phase ?? mode,
    attempt,
    ...(triggeringActor && { triggeredBy: actorType(triggeringActor) }),
  };
}

// Returns true or false, or null when the trigger cannot be determined.
export function manualResume(run, trigger, index) {
  if (!trigger) return null;
  const attempt = trigger.attempt ?? run.attempt ?? 1;
  if (attempt > 1) {
    if (!trigger.triggeredBy) return null;
    return trigger.triggeredBy === 'human';
  }
  if (index > 0 && trigger.event === 'issues' && trigger.actor === 'human') {
    // Only an authorized issues.labeled event can enter development and
    // write progress. Duplicate label events that exit early leave no run.
    if (!trigger.phase) return null;
    return trigger.phase === 'develop';
  }
  return (
    index > 0 &&
    trigger.event === 'workflow_dispatch' &&
    (trigger.triggeredBy ?? trigger.actor) === 'human'
  );
}

export const failureCategories = {
  human: '사람 판단',
  transient: '일시 오류',
  validation: '검증 실패',
  initialization: '초기화 실패',
  budget: '한도 소진',
  other: '기타',
};

const stopStatuses = new Set(['needs_human', 'failed', 'ci_failed']);
const codeCategories = {
  model_needs_human: 'human',
  review_verification_needed: 'human',
  review_needs_human: 'human',
  review_changes_requested: 'human',
  review_result_invalid: 'human',
  candidate_incomplete: 'human',
  protected_paths_required: 'human',
  dependency_blocked: 'human',
  ui_targets_invalid: 'human',
  codex_development_timeout: 'transient',
  review_api_thinking: 'transient',
  base_changed: 'transient',
  validation_failed: 'validation',
  validation_baseline_failed: 'validation',
  review_repair_limit: 'validation',
  ui_spec_unread: 'validation',
  initialization_failed: 'initialization',
  codex_request_limit: 'budget',
  claude_request_limit: 'budget',
  development_time_limit: 'budget',
};
const causeCategories = {
  github_transport: 'transient',
  provider_error: 'transient',
  base_changed: 'transient',
};
// Entries written before `cause` existed only carry their message.
const legacyMessages = [
  [
    /전송 실패|API 응답을 확인할 수 없습니다|API HTTP \d+|(?:dev|main)가 바뀌었습니다/,
    'transient',
  ],
  [/보완 한도|격리 검사 실패/, 'validation'],
  [/요청 한도|요청이 \d+회 미만|시간 한도/, 'budget'],
  [/변경을 요청했습니다|사람의 판단/, 'human'],
];

export function failureCategory({ status, code, cause, message }) {
  if (code === 'review_repair_queued' || !stopStatuses.has(status)) return null;
  if (status === 'ci_failed') return 'validation';
  if (cause === 'github_transport') return 'transient';
  if (codeCategories[code]) return codeCategories[code];
  if (causeCategories[cause]) return causeCategories[cause];
  const legacy = legacyMessages.find(([pattern]) =>
    pattern.test(message ?? ''),
  );
  if (legacy) return legacy[1];
  // Older model hand-offs stored the model's explanation as the message.
  return status === 'needs_human' ? 'human' : 'other';
}

const repairPattern = /^격리 검사 (\S+) 실패를 (?:Codex|Claude)가 보완합니다/;
const passing = new Set(['waiting_ci', 'merged', 'completed']);

export async function summarizeHistory(
  history,
  resolveTrigger = async () => undefined,
) {
  const runs = history.runs.filter(({ entries }) => entries.length);
  const stops = Object.fromEntries(
    Object.keys(failureCategories).map((key) => [key, 0]),
  );
  const repairs = {};
  let manualResumes = 0;
  let unknownTriggers = 0;
  for (const [index, run] of runs.entries()) {
    const trigger = run.trigger ?? (await resolveTrigger(run));
    const manual = manualResume(run, trigger, index);
    if (manual === null) unknownTriggers++;
    else if (manual) manualResumes++;
    for (const { message } of run.entries) {
      const stage = repairPattern.exec(message ?? '')?.[1];
      if (stage) repairs[stage] = (repairs[stage] ?? 0) + 1;
    }
    const category = failureCategory(run.entries.at(-1));
    if (category) stops[category]++;
  }
  const first = runs[0]?.entries.at(-1);
  const last = runs.at(-1)?.entries.at(-1);
  const startedAt = runs[0]?.entries[0].at;
  const finishedAt = last?.at;
  const completed = last?.status === 'completed';
  const stopCount = Object.values(stops).reduce((sum, count) => sum + count, 0);
  return {
    runs: runs.length,
    archivedRuns: history.archived?.count ?? 0,
    firstResult: !first
      ? null
      : passing.has(first.status) || first.status === 'waiting_dependency'
        ? 'passed'
        : `${first.status}:${first.code}`,
    manualResumes,
    unknownTriggers,
    repairs,
    stops,
    startedAt,
    finishedAt,
    minutes:
      startedAt && finishedAt
        ? Math.round((Date.parse(finishedAt) - Date.parse(startedAt)) / 60_000)
        : null,
    completed,
    // Unknown triggers leave the result open instead of counting as unattended.
    unattended:
      completed && !stopCount && !manualResumes && !history.archived
        ? unknownTriggers
          ? null
          : true
        : false,
  };
}

function unattendedLabel({ completed, unattended }) {
  if (!completed) return '미완료';
  if (unattended === null) return '확인 불가';
  return unattended ? '예' : '아니요';
}

export function renderSummary(rows) {
  const categories = Object.keys(failureCategories);
  const header = [
    '이슈',
    '실행',
    '첫 실행',
    '수동 재개',
    '검사 보완',
    ...categories.map((key) => failureCategories[key]),
    '소요(분)',
    '무개입 완료',
  ];
  const lines = [
    `| ${header.join(' | ')} |`,
    `|${header.map(() => '---').join('|')}|`,
  ];
  for (const { issue, summary } of rows) {
    const repairs = Object.entries(summary.repairs)
      .map(([stage, count]) => `${stage}×${count}`)
      .join(', ');
    lines.push(
      `| #${issue} | ${summary.runs}${summary.archivedRuns ? `+${summary.archivedRuns}` : ''} | ${summary.firstResult ?? '-'} | ${summary.manualResumes} | ${repairs || 0} | ${categories.map((key) => summary.stops[key]).join(' | ')} | ${summary.minutes ?? '-'} | ${unattendedLabel(summary)} |`,
    );
  }
  const completed = rows.filter(({ summary }) => summary.completed).length;
  const unattended = rows.filter(({ summary }) => summary.unattended).length;
  const unknown = rows.filter(
    ({ summary }) => summary.unattended === null,
  ).length;
  const resumes = rows.reduce(
    (sum, { summary }) => sum + summary.manualResumes,
    0,
  );
  lines.push(
    '',
    `완료 ${completed}/${rows.length}, 무개입 완료 ${unattended}/${rows.length}${unknown ? ` (확인 불가 ${unknown})` : ''}, 수동 재개 ${resumes}회`,
  );
  return lines.join('\n');
}

export function cohortIncludes(issue, cutoff, byClosure) {
  if (issue.pull_request) return false;
  if (!byClosure) return issue.created_at >= cutoff;
  return (
    issue.state === 'closed' &&
    issue.state_reason === 'completed' &&
    issue.closed_at >= cutoff
  );
}

async function main(args) {
  const option = (name) => {
    const index = args.indexOf(`--${name}`);
    return index < 0 ? undefined : args[index + 1];
  };
  const since = option('since');
  const closedSince = option('closed-since');
  const issues = option('issues')?.split(',').map(Number);
  const date = closedSince ?? since;
  const cutoff = date && `${date}T00:00:00Z`;
  if (
    !process.env.GH_TOKEN ||
    Number(Boolean(since)) +
      Number(Boolean(closedSince)) +
      Number(Boolean(issues)) !==
      1 ||
    (date &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(Date.parse(cutoff)) ||
        new Date(cutoff).toISOString().slice(0, 10) !== date)) ||
    issues?.some((number) => !Number.isSafeInteger(number) || number < 1)
  )
    throw new Error(
      'GH_TOKEN과 --since YYYY-MM-DD, --closed-since YYYY-MM-DD, --issues 번호,번호 중 하나를 지정하세요.',
    );
  const { createGitHub } = await import('./github.mjs');
  const { approvalLabels } = await import('./config.mjs');
  const gh = createGitHub({ token: process.env.GH_TOKEN });
  const numbers =
    issues ??
    (
      await Promise.all(
        approvalLabels.map((label) =>
          gh.pages(
            `/issues?labels=${encodeURIComponent(label)}&state=${closedSince ? 'closed' : 'all'}&since=${cutoff}`,
          ),
        ),
      )
    )
      .flat()
      .filter((item) => cohortIncludes(item, cutoff, Boolean(closedSince)))
      .map(({ number }) => number)
      .filter((number, index, all) => all.indexOf(number) === index)
      .sort((a, b) => a - b);
  const triggers = new Map();
  // A failed lookup stays unknown, so the issue is reported as undetermined.
  async function resolveTrigger({ id, attempt = 1 }) {
    if (!id) return undefined;
    const key = `${id}/${attempt}`;
    if (!triggers.has(key)) {
      const run = await gh
        .repo(`/actions/runs/${id}/attempts/${attempt}`)
        .catch(() => null);
      triggers.set(
        key,
        run && {
          event: run.event,
          actor: actorType(run.actor?.login, run.actor?.type),
          attempt: run.run_attempt ?? attempt,
          ...(run.triggering_actor && {
            triggeredBy: actorType(
              run.triggering_actor.login,
              run.triggering_actor.type,
            ),
          }),
        },
      );
    }
    return triggers.get(key);
  }
  const rows = [];
  for (const issue of numbers) {
    const history = (await gh.pages(`/issues/${issue}/comments`))
      .filter(({ user }) => user?.login === 'github-actions[bot]')
      .map(({ body }) => progressHistory(body))
      .findLast(Boolean);
    if (history)
      rows.push({
        issue,
        summary: await summarizeHistory(history, resolveTrigger),
      });
  }
  console.log(renderSummary(rows));
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main(process.argv.slice(2));
