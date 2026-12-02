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

export function runTrigger(eventName, event, mode) {
  if (!eventName) return undefined;
  const sender = event?.sender;
  return {
    event: eventName,
    actor:
      sender?.type === 'Bot' || sender?.login?.endsWith('[bot]')
        ? 'bot'
        : 'human',
    phase: event?.inputs?.phase ?? mode,
  };
}

export const failureCategories = {
  human: '사람 판단',
  transient: '일시 오류',
  validation: '검증 실패',
  budget: '한도 소진',
  other: '기타',
};

const stopStatuses = new Set(['needs_human', 'failed', 'ci_failed']);
const codeCategories = {
  model_needs_human: 'human',
  review_verification_needed: 'human',
  review_needs_human: 'human',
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
  codex_request_limit: 'budget',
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
    /전송 실패|API 응답을 확인할 수 없습니다|API HTTP \d+|dev가 바뀌었습니다/,
    'transient',
  ],
  [/보완 한도|격리 검사 실패/, 'validation'],
  [/요청 한도|요청이 \d+회 미만|시간 한도/, 'budget'],
  [/변경을 요청했습니다|사람의 판단/, 'human'],
];

export function failureCategory({ status, code, cause, message }) {
  if (!stopStatuses.has(status)) return null;
  if (status === 'ci_failed') return 'validation';
  if (codeCategories[code]) return codeCategories[code];
  if (causeCategories[cause]) return causeCategories[cause];
  const legacy = legacyMessages.find(([pattern]) =>
    pattern.test(message ?? ''),
  );
  if (legacy) return legacy[1];
  // Older model hand-offs stored the model's explanation as the message.
  return status === 'needs_human' ? 'human' : 'other';
}

const repairPattern = /^격리 검사 (\S+) 실패를 Codex가 보완합니다/;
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
  for (const [index, run] of runs.entries()) {
    const trigger = run.trigger ?? (await resolveTrigger(run));
    if (
      index > 0 &&
      trigger?.event === 'workflow_dispatch' &&
      trigger.actor === 'human'
    )
      manualResumes++;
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
    repairs,
    stops,
    startedAt,
    finishedAt,
    minutes:
      startedAt && finishedAt
        ? Math.round((Date.parse(finishedAt) - Date.parse(startedAt)) / 60_000)
        : null,
    completed,
    unattended: completed && !stopCount && !manualResumes && !history.archived,
  };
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
      `| #${issue} | ${summary.runs}${summary.archivedRuns ? `+${summary.archivedRuns}` : ''} | ${summary.firstResult ?? '-'} | ${summary.manualResumes} | ${repairs || 0} | ${categories.map((key) => summary.stops[key]).join(' | ')} | ${summary.minutes ?? '-'} | ${summary.unattended ? '예' : summary.completed ? '아니요' : '미완료'} |`,
    );
  }
  const completed = rows.filter(({ summary }) => summary.completed).length;
  const unattended = rows.filter(({ summary }) => summary.unattended).length;
  const resumes = rows.reduce(
    (sum, { summary }) => sum + summary.manualResumes,
    0,
  );
  lines.push(
    '',
    `완료 ${completed}/${rows.length}, 무개입 완료 ${unattended}/${rows.length}, 수동 재개 ${resumes}회`,
  );
  return lines.join('\n');
}

async function main(args) {
  const option = (name) => {
    const index = args.indexOf(`--${name}`);
    return index < 0 ? undefined : args[index + 1];
  };
  const since = option('since');
  const issues = option('issues')?.split(',').map(Number);
  if (!process.env.GH_TOKEN || (!since && !issues))
    throw new Error(
      'GH_TOKEN과 --since YYYY-MM-DD 또는 --issues 번호,번호를 지정하세요.',
    );
  const { createGitHub } = await import('./github.mjs');
  const gh = createGitHub({ token: process.env.GH_TOKEN });
  const numbers =
    issues ??
    (
      await gh.pages(
        `/issues?labels=ai:develop&state=all&since=${since}T00:00:00Z`,
      )
    )
      .filter(
        (item) => !item.pull_request && item.created_at >= `${since}T00:00:00Z`,
      )
      .map(({ number }) => number)
      .sort((a, b) => a - b);
  const triggers = new Map();
  async function resolveTrigger({ id }) {
    if (!id) return undefined;
    if (!triggers.has(id)) {
      const run = await gh.repo(`/actions/runs/${id}`).catch(() => null);
      triggers.set(
        id,
        run && {
          event: run.event,
          actor: run.triggering_actor?.type === 'Bot' ? 'bot' : 'human',
        },
      );
    }
    return triggers.get(id);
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
