export const config = {
  limits: {
    turns: 15,
    reviewTurns: 15,
    reviewOutputTokens: 12_000,
    developmentOutputTokens: { codex: 12_000, claude: 24_000 },
    developmentRetryOutputTokens: { codex: 18_000, claude: 36_000 },
    developmentRequestTimeout: 240_000,
    edits: 25,
    toolCallsPerTurn: 4,
    toolCallsTotal: 24,
    idleTimeout: 120_000,
    requestTimeout: 180_000,
    codexEffort: 'medium',
  },
};

export const agents = {
  codex: { name: 'Codex', email: 'noreply@openai.com' },
  claude: { name: 'Claude', email: 'noreply@anthropic.com' },
};

export const approvalLabels = ['ai:develop', 'ai:develop:claude'];

export function developerForLabel(label) {
  return label === 'ai:develop:claude' ? 'claude' : 'codex';
}

export function reviewAgent(state) {
  return state.developer === 'claude' ? 'codex' : 'claude';
}

export function developerCredit(state) {
  const { name, email } = agents[state.developer ?? 'codex'];
  return `Co-authored-by: ${name} <${email}>`;
}

export const uiSpecUnreadMessage =
  '관련 UI 테스트 본문을 확인하지 않아 개발 완료 또는 리뷰 승인을 기록할 수 없습니다.';
export class ClaudeThinkingRejection extends Error {
  constructor(message) {
    super(message);
    this.diagnostic = message;
  }
}
