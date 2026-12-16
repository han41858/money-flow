# 공통 자동 개발 엔진 v2 전환

## 전환 준비

- [저장소 설정](https://github.com/han41858/money-flow/issues/334)과 [프리뷰 연동](https://github.com/han41858/money-flow/issues/335)의 적용 상태를 확인합니다. 같은 HEAD의 성공 Deployment와 최신 상태는 Vercel GitHub App이 기록하고, URL은 프로젝트와 소유자 범위가 일치해야 합니다.
- 보호 환경 `ai-development`에 `AI_STATE_KEY`와 게시·머지 공용 fine-grained PAT `AI_GITHUB_TOKEN`을 등록합니다. PAT 범위는 Money Flow 저장소의 Contents와 Pull requests 읽기/쓰기로 제한하고 `main` 보호 규칙을 적용합니다. 기존 실행기의 `AI_AUTOMATION_TOKEN`은 전환과 기존 작업 인계가 끝날 때 정리합니다.
- 아래 Dockerfile로 검증 이미지를 구성합니다. pnpm 잠금 파일, Java, Firestore Emulator, Chromium을 이미지에 포함합니다. 기존 검사 명령을 재사용하며 이미지의 의존성 입력이 후보와 다르면 검사에서 실패합니다.

```sh
docker build -f .github/ai-validation/Dockerfile -t money-flow-v2-validation .
```

- 이미지를 GitHub 러너가 읽을 수 있는 레지스트리에 게시합니다. 게시된 manifest digest로 정책을 생성합니다. 생성기는 기존 정책을 덮어쓰지 않습니다.

```sh
node .github/ai-validation/policy.mjs "$MONEY_FLOW_VALIDATION_IMAGE"
```

## 미해결 호환성

공통 엔진 `ac5c3373cd5a9a0abf8b99fd2d89e4631f33fd0472cb7410737cd6a2d6f5ffb5`는 GitHub의 네이티브 선행 이슈 관계와 순차 하위를 지원합니다. Money Flow의 본문 `선행 이슈:` 및 `선행 PR:`와 수동 머지 증빙을 그대로 소비하지 못합니다. 기존 지정을 무시한 개발이 시작될 수 있으므로 이 경로의 호환성이 확보되기 전에는 운영 워크플로를 교체하지 않습니다. 기존 추적용 상위 이슈와 순차 개발용 상위를 구분합니다.

후보 정책의 디렉터리 허용은 기존 엔진의 확장자·설정 파일 제한보다 넓습니다. v2는 파일 경로 또는 디렉터리 접두어만 지원합니다. 기존의 `.md`, `.ts`, `.tsx`, `.css`와 `tests/firestoreRules.mjs` 예외, 숨김·도구 설정 파일 제외를 동일하게 강제할 수 있어야 활성화합니다.

`Preview` Deployment의 Vercel 기본 주소는 배포마다 호스트가 바뀝니다. 워크플로는 Vercel API에서 프로젝트와 커밋을 확인하고 Vercel GitHub App의 성공 기록을 기다립니다. 공통 엔진에는 `preview.environment: Preview`와 `preview.vercel`의 프로젝트 `money-flow`, 소유자 범위 `han41858`을 지정합니다.

전환 검증에서는 URL 게시 후 권한 있는 사용자의 이슈 `preview` 제거, HEAD 또는 Deployment 변경 후 재확인, 결과 누락 시 머지 보류를 확인합니다. PR에만 붙인 `preview`는 배포 요청에만 사용하며, 이슈의 `ai:manual-merge`는 프리뷰 확인 여부와 별도로 보류를 유지해야 합니다.

v2의 서명된 상태는 기존 실행기의 재개 입력이 아닙니다. 교체 전에는 열린 승인 이슈, 미결 PR, 진행 중인 실행과 예약을 대조하고 누적 요청·토큰·보완 횟수와 완료 증빙을 확인합니다. 작업을 기존 실행기에서 마치거나 사람에게 인계한 뒤 전환합니다. 이전 댓글·실행 기록은 이력으로 보존합니다. 과거 라벨에서 작업을 자동 재시작하지 않습니다.

## 활성화와 복구

- 최종 전환 PR에서 검증된 전체 SHA로 개발·대조·호환성 호출부를 고정합니다. 기존 개발과 머지 후속 실행기를 같은 변경에서 교체하고, CI의 `검증` 및 Vercel PROD 트리거를 유지합니다.
- 호환성 검사 결과, 실제 프리뷰 호스트, CI·독립 리뷰·머지·이슈 종료 및 각 보류 조건의 모의 결과를 대조합니다. 전환 이후에는 운영 배포 상태도 확인합니다.
- 전환 문제가 생기면 추가 개발 승인을 중지하고 현재 작업과 예약을 먼저 대조합니다. v2에서 열린 작업을 완료하거나 인계한 뒤 전환 PR을 되돌립니다. 양쪽 실행기가 같은 작업을 처리하지 않도록 관리하며 기존 이력이 있는 이슈는 상태를 확인한 뒤에만 재개합니다.
