import { issueClosingPull } from './dependencies.mjs';
import { repository, safeText, Stop } from './github.mjs';

export const verifiedPreflight =
  '관리자 승인과 선행 작업의 main 반영은 실행기가 확인했습니다. 이미 통과한 조건을 다시 확인하거나 사용자에게 요청하지 마세요.';

export function capturePullDescription(previous, plan) {
  return previous ?? { title: plan.title, summary: safeText(plan.summary) };
}

export class ModelHandoff extends Stop {
  constructor(code, message, explanation) {
    super(message);
    this.code = code;
    this.explanation = safeText(explanation);
  }
}

export function developmentHandoff(plan, protectedPaths, published) {
  const paths = protectedPaths.map((path) => `\`${path}\``).join(', ');
  const action = published
    ? '작업 PR에서 변경을 이어가세요.'
    : '해결한 뒤 Actions에서 phase: restart와 현재 실행 번호로 재개하세요.';
  if (paths)
    return new ModelHandoff(
      'protected_paths_required',
      `개발 중 보호 파일 수정이 필요합니다 (${paths}). 수동 PR로 main에 반영하세요. ${action}`,
      plan.summary,
    );
  if (plan.candidateIncomplete || plan.status === 'completed')
    return new ModelHandoff(
      'candidate_incomplete',
      `검증할 편집 후보가 제출되지 않았습니다. ${published ? action : 'Actions에서 phase: restart와 현재 실행 번호로 다시 시도할 수 있습니다.'}`,
      plan.summary,
    );
  return new ModelHandoff(
    'model_needs_human',
    `개발 결과를 확정하지 못했습니다. 아래 모델 설명에서 필요한 판단을 확인하세요. ${action}`,
    plan.summary,
  );
}

export async function syncClosedIssue(gh, state, number) {
  if (!state || state.status === 'completed') return;
  const path = `/issues/${number}`;
  const completed = (issue) =>
    issue.state === 'closed' && issue.state_reason === 'completed';
  const issue = await gh.repo(path);
  if (!completed(issue)) {
    if (issue.state === 'open') await gh.recordClosureNotice(number, false);
    return;
  }
  const pull = await issueClosingPull(gh, issue);
  if (!completed(await gh.repo(path))) return;
  if (Number.isSafeInteger(pull?.number)) {
    const link = `[PR #${pull.number}](https://github.com/${repository}/pull/${pull.number})`;
    await gh.record(
      state,
      'completed',
      `수동 완료를 확인했습니다. ${link}의 병합 커밋이 현재 main에 있습니다.`,
      'manual_completed',
    );
  } else {
    await gh.recordClosureNotice(number, true);
  }
}
