import { Stop } from './github.mjs';

export function createRepairBudget(deadline, now = Date.now) {
  const maxValidationRepairs = 2;
  const maxReviewRepairs = 2;
  const maxCodexRequests = 36;
  let validationRepairs = 0;
  let reviewRepairs = 0;
  let codexRequests = 0;

  return {
    beforeRequest(agent) {
      if (now() >= deadline)
        throw new Stop('전체 개발 시간 한도를 초과했습니다.');
      if (agent !== 'codex') return;
      if (codexRequests >= maxCodexRequests)
        throw new Stop(
          `Codex 전체 요청 한도(${maxCodexRequests}회)에 도달했습니다.`,
        );
      codexRequests++;
    },
    repairValidation() {
      if (validationRepairs >= maxValidationRepairs) return null;
      validationRepairs++;
      return { used: validationRepairs, limit: maxValidationRepairs };
    },
    repairReview() {
      if (reviewRepairs >= maxReviewRepairs)
        throw new Stop(
          `Claude 리뷰 반영 한도(${maxReviewRepairs}회)에 도달했습니다. PR을 확인하세요.`,
        );
      reviewRepairs++;
      validationRepairs = 0;
    },
  };
}
