import { Stop } from './github.mjs';

export class RepairLimit extends Stop {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function createRepairBudget(deadline, now = Date.now) {
  const maxValidationRepairs = 2;
  const maxReviewRepairs = 2;
  const maxCodexRequests = 36;
  let validationRepairs = 0;
  let reviewRepairs = 0;
  const minimumCandidateRequests = 3;
  let codexRequests = 0;

  function assertTime() {
    if (now() >= deadline)
      throw new RepairLimit(
        'development_time_limit',
        '전체 개발 시간 한도를 초과했습니다.',
      );
  }

  function requestLimit(message) {
    return new RepairLimit('codex_request_limit', message);
  }

  return {
    startCandidate() {
      assertTime();
      if (maxCodexRequests - codexRequests < minimumCandidateRequests)
        throw requestLimit(
          `Codex 요청이 ${minimumCandidateRequests}회 미만 남아 새 후보를 시작할 수 없습니다.`,
        );
    },
    beforeRequest(agent) {
      assertTime();
      if (agent !== 'codex') return;
      if (codexRequests >= maxCodexRequests)
        throw requestLimit(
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
        throw new RepairLimit(
          'review_repair_limit',
          `Claude 리뷰 반영 한도(${maxReviewRepairs}회)에 도달했습니다. PR을 확인하세요.`,
        );
      reviewRepairs++;
      validationRepairs = 0;
    },
  };
}
