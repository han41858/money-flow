import { agents } from './config.mjs';
import { Stop } from './github.mjs';

export class RepairLimit extends Stop {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function createRepairBudget(
  deadline,
  now = Date.now,
  developer = 'codex',
) {
  const maxValidationRepairs = 4;
  const maxStageRepairs = 2;
  const stageRepairs = new Map();
  const maxReviewRepairs = 2;
  const maxDeveloperRequests = 36;
  let validationRepairs = 0;
  let reviewRepairs = 0;
  const minimumCandidateRequests = 3;
  let developerRequests = 0;

  function assertTime() {
    if (now() >= deadline)
      throw new RepairLimit(
        'development_time_limit',
        '전체 개발 시간 한도를 초과했습니다.',
      );
  }

  function requestLimit(message) {
    return new RepairLimit(`${developer}_request_limit`, message);
  }

  return {
    startCandidate() {
      assertTime();
      if (maxDeveloperRequests - developerRequests < minimumCandidateRequests)
        throw requestLimit(
          `${agents[developer].name} 요청이 ${minimumCandidateRequests}회 미만 남아 새 후보를 시작할 수 없습니다.`,
        );
    },
    beforeRequest(agent) {
      assertTime();
      if (agent !== developer) return;
      if (developerRequests >= maxDeveloperRequests)
        throw requestLimit(
          `${agents[developer].name} 전체 요청 한도(${maxDeveloperRequests}회)에 도달했습니다.`,
        );
      developerRequests++;
    },
    repairValidation(stage) {
      const used = stageRepairs.get(stage) ?? 0;
      if (used >= maxStageRepairs || validationRepairs >= maxValidationRepairs)
        return null;
      stageRepairs.set(stage, used + 1);
      return {
        used: ++validationRepairs,
        limit: maxValidationRepairs,
        stageUsed: used + 1,
        stageLimit: maxStageRepairs,
      };
    },
    repairReview() {
      if (reviewRepairs >= maxReviewRepairs)
        throw new RepairLimit(
          'review_repair_limit',
          `리뷰 반영 한도(${maxReviewRepairs}회)에 도달했습니다. PR을 확인하세요.`,
        );
      reviewRepairs++;
      validationRepairs = 0;
      stageRepairs.clear();
    },
  };
}
