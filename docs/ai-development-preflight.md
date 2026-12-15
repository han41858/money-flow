# 공통 자동 개발 엔진 전환 전 설정 확인

[전환 작업 #333](https://github.com/han41858/money-flow/issues/333)의 저장소 설정과 활성화 조건입니다.

| 항목                    | 확인 결과                                                                                                         |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 기본 브랜치와 필수 검사 | `main`. 활성 Ruleset은 GitHub Actions의 `검증`과 최신 기준 반영을 요구합니다. 우회 주체는 없습니다.               |
| 머지 방식               | 저장소와 `main` Ruleset에서 squash를 허용합니다.                                                                  |
| 실행 환경               | `ai-development`의 선택 브랜치는 `main` 한 개입니다.                                                              |
| 라벨 정의               | `ai:develop`, `ai:develop:claude`, `ai:stop`, `preview`에 더해 `ai:sequential`, `ai:manual-merge`를 등록했습니다. |
| 변수와 비밀             | GitHub 설정 API가 현재 자격 증명으로 조회를 거부했습니다. 저장소 관리자의 확인이 필요합니다.                      |

전환 전에 `ai-development` 환경에서 `AI_CODEX_MODEL`과 `AI_CLAUDE_MODEL`, `OPENAI_API_KEY`와 `ANTHROPIC_API_KEY`, 기존 `AI_STATE_KEY`를 확인합니다. `AI_PUBLISH_TOKEN`은 브랜치와 PR 게시, `AI_MERGE_TOKEN`은 완료 단계의 머지에 사용하도록 권한과 자격 증명을 분리합니다. 저장소 공통 비밀로 중복 등록된 항목과 브랜치 보호 우회 권한도 확인합니다.

`main` 머지는 기존 Vercel PROD 자동 배포를 시작합니다. 활성화 직전에 위 설정과 배포 위임 범위를 다시 확인합니다.
