# Firebase 인증과 클라우드 저장

Firebase가 설정된 환경에서는 Google 로그인 후 개인 흐름 목록과 편집기를 엽니다. 로그인 상태는 브라우저에 저장되며, 새로고침하면 Firebase 인증 상태를 확인한 뒤 개인 화면을 표시합니다. 공개 공유 링크는 로그인 없이 열 수 있습니다.

## 환경별 설정

1. 운영과 비운영용 Firebase 프로젝트를 분리한다. 각 프로젝트에 웹 앱을 등록하고 Firebase Console의 **Authentication → Sign-in method**에서 Google을 활성화한다.
2. **Authentication → Settings → Authorized domains**에 해당 환경의 앱 호스트만 추가한다. 개발 프로젝트에서 로컬로 테스트하려면 `localhost`를 명시적으로 등록한다. 프리뷰도 실제로 테스트할 호스트를 등록해야 한다.
3. 웹 앱의 공개 SDK 설정을 다음 이름으로 입력한다. 로컬에서는 커밋하지 않는 `.env.local`을 사용한다. Vercel에서는 Preview와 Production에 해당 프로젝트 값을 각각 등록하고 다시 빌드한다. 네 값 중 하나라도 비어 있으면 해당 환경에서 Google 로그인이 비활성화된다.

| Vite 변수                   | Firebase 웹 앱 값 |
| --------------------------- | ----------------- |
| `VITE_FIREBASE_API_KEY`     | `apiKey`          |
| `VITE_FIREBASE_AUTH_DOMAIN` | `authDomain`      |
| `VITE_FIREBASE_PROJECT_ID`  | `projectId`       |
| `VITE_FIREBASE_APP_ID`      | `appId`           |

이 값은 브라우저 번들에 포함되는 공개 클라이언트 구성이다. 데이터 접근 권한을 부여하는 비밀이 아니다. 서비스 계정 JSON, Admin SDK 비공개 키, OAuth 클라이언트 비밀, 액세스·갱신 토큰은 `VITE_` 변수나 저장소에 넣지 않는다. 이 기능에 서버 자격 증명은 필요하지 않다.

## 개인 흐름 저장소

Firebase 웹 앱 설정이 있으면 첫 화면에서 로그인하고, 같은 계정으로 각 기기의 **내 흐름**을 엽니다. 기존 로컬 흐름은 **이 브라우저에서 가져오기**에서 선택해 새 클라우드 사본으로 만들 수 있습니다. 가져온 뒤에도 원래 브라우저 데이터는 그대로 유지됩니다. Firebase 미설정 환경에서는 기존 로컬 편집기로 열립니다. 공개 스냅샷 링크는 로그아웃 상태에서도 열 수 있습니다.

클라우드 문서는 `users/{uid}/diagrams/{id}`에 저장됩니다. 각 문서에는 검증된 다이어그램 전체, 목록에 표시할 이름·수정 시각, 스키마 버전, 저장 버전이 들어갑니다. 클라이언트는 인코딩한 본문을 850 KiB로 제한합니다. 문서 본문은 검색 인덱스에서 제외합니다. 이름, 노드, 연결선, 중첩 그룹과 뷰포트 수정은 450ms 동안 모아 저장합니다.

저장과 삭제는 Firestore 트랜잭션에서 서버 버전을 확인합니다. 다른 기기가 먼저 수정한 경우 최신 내용을 열거나 현재 편집 내용을 새 흐름으로 보관할 수 있습니다. 오프라인 수정은 같은 탭에 임시 저장하며, 재연결 시에도 버전을 확인한 뒤 저장합니다. 저장 오류가 계속되면 JSON으로도 백업할 수 있습니다.

### Firestore 준비와 검증

Firestore를 활성화한 개발 프로젝트에 `firestore.rules`와 `firestore.indexes.json`을 적용한 뒤 두 기기에서 같은 계정으로 저장·열기·수정을 확인합니다. 운영은 운영용 Firebase 프로젝트에 별도로 적용합니다. 규칙은 로그인 사용자만 자기 경로의 문서를 조회·생성·수정·삭제하도록 제한합니다.

대상 프로젝트를 확인한 뒤 저장소 루트에서 실행합니다.

```sh
npx --yes --ignore-scripts firebase-tools@15.37.0 deploy --only firestore:rules,firestore:indexes --project "$MONEY_FLOW_FIREBASE_PROJECT_ID"
```

로컬 에뮬레이터에서는 다른 계정과 비로그인 읽기·쓰기·삭제 거부, 문서 크기 제한, 실시간 버전 변경, 오프라인 복귀 후 이전 버전 저장·삭제 거부를 검증합니다. Java 21과 Node 24가 있는 환경에서 다음을 실행합니다.

```sh
npx --yes --ignore-scripts firebase-tools@15.37.0 emulators:exec --only firestore --project demo-money-flow "node --test tests/firestoreRules.mjs"
```

## 설정 후 확인

- 로그아웃 상태에서 `/#cloud`로 직접 이동하면 로그인 안내만 표시된다.
- Google 로그인 창을 닫으면 취소 안내가, 팝업을 차단하면 실패 안내와 재시도 방법이 표시된다.
- 로그인한 뒤 같은 브라우저에서 새로고침하면 로그인 상태가 복원된다. 로그아웃하고 다시 새로고침하면 로그인 안내가 표시된다.
- 로그인한 뒤 **내 흐름 → 이 브라우저에서 가져오기**로 기존 로컬 흐름을 복사하고 수정할 수 있다. 공개 공유 링크는 로그인 없이 열린다.

자동 브라우저 테스트는 Firebase 미설정 상태와 테스트용 인증 모듈로 설정된 상태를 각각 확인한다. 실제 Google 계정 로그인은 구성된 비운영 환경에서 확인한다.
