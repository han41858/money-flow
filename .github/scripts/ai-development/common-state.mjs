import { reviewAgent } from './config.mjs';

// 외부 관측 도구가 읽는 상태 기록 공통 필드입니다.
// 이름과 형식은 docs/ai-development.md의 "상태 기록 공통 필드"를 따릅니다.
const commonVersion = 1;

// 내부 상태 이름은 그대로 두고, 권장 상태와 단계 코드에 대응시킵니다.
export const commonStatuses = {
  waiting_dependency: { status: 'waiting_dependency' },
  developing: { status: 'developing' },
  publishing: { status: 'developing', phase: 'publication' },
  reviewing: { status: 'reviewing', phase: 'review' },
  waiting_ci: { status: 'waiting_ci', phase: 'ci' },
  ci_failed: { status: 'ci_failed', phase: 'ci' },
  needs_human: { status: 'needs_human' },
  failed: { status: 'failed' },
  merged: { status: 'merged' },
  completed: { status: 'completed' },
};

const reasonStatuses = ['needs_human', 'failed', 'ci_failed'];

const positive = (value) => Number.isSafeInteger(value) && value > 0;

const isCode = (value) =>
  typeof value === 'string' && /^[a-z]+(?:_[a-z]+)*$/.test(value);

const isCommit = (value) =>
  typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);

const isUtcTime = (value) =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value) &&
  Number.isFinite(Date.parse(value));

// 내부 상태를 바꾸지 않고 공통 필드를 만듭니다.
// 필수 필드를 모두 채울 수 없으면 공통 기록을 남기지 않습니다.
export function commonState(state, { runId, attempt }) {
  const mapped = Object.hasOwn(commonStatuses, state.status)
    ? commonStatuses[state.status]
    : undefined;
  if (
    !mapped ||
    !positive(state.issue) ||
    !positive(runId) ||
    !positive(attempt) ||
    !isUtcTime(state.updatedAt)
  )
    return;
  const common = {
    version: commonVersion,
    issue: state.issue,
    status: mapped.status,
    runId,
    attempt,
    updatedAt: state.updatedAt,
  };
  if (positive(state.pr)) common.pullNumber = state.pr;
  if (isCommit(state.base)) common.base = state.base;
  if (isCommit(state.head)) common.head = state.head;
  if (mapped.phase) common.phase = mapped.phase;
  // 승인 라벨로 개발자가 정해지기 전의 기록은 Codex 개발로 해석합니다.
  const developer = state.developer ?? 'codex';
  if (['codex', 'claude'].includes(developer)) {
    common.developer = developer;
    common.reviewer = reviewAgent({ developer });
  }
  if (reasonStatuses.includes(mapped.status))
    common.reasonCode = isCode(state.code) ? state.code : mapped.status;
  return common;
}
