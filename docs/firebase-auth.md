# Firebase 인증과 클라우드 저장

Firebase가 설정된 환경에서는 Google 로그인과 UID 승인을 마친 계정이 개인 흐름 목록과 편집기를 열 수 있습니다. 로그인 상태는 브라우저에 저장되며, 새로고침하면 Firebase 인증과 현재 사용 권한을 확인합니다. 공개 공유 링크는 로그인 없이 열 수 있습니다.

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

동기화가 활성화된 환경에서는 첫 화면에서 **Google로 로그인** 또는 **이 브라우저에서 편집**을 선택합니다. 미승인 계정도 로컬 편집을 이용할 수 있습니다. 승인된 계정은 기기마다 같은 클라우드 **내 흐름**을 엽니다. **이 브라우저에서 가져오기**에서 원하는 로컬 흐름을 선택하면 새 클라우드 사본을 만들고 브라우저 원본을 보존합니다. 공개 스냅샷 링크는 로그아웃 상태에서도 열 수 있습니다.

클라우드 문서는 `users/{uid}/diagrams/{id}`에 저장됩니다. 각 문서에는 검증된 다이어그램 전체, 목록에 표시할 이름·수정 시각, 스키마 버전, 저장 버전이 들어갑니다. 클라이언트는 인코딩한 본문을 850 KiB로 제한합니다. 문서 본문은 검색 인덱스에서 제외합니다. 이름, 노드, 연결선, 중첩 그룹과 뷰포트 수정은 450ms 동안 모아 저장합니다.

저장과 삭제는 Firestore 트랜잭션에서 서버 버전을 확인합니다. 다른 기기가 먼저 수정한 경우 최신 내용을 열거나 현재 편집 내용을 새 흐름으로 보관할 수 있습니다. 오프라인 수정은 같은 탭에 임시 저장하며, 재연결 시에도 버전을 확인한 뒤 저장합니다. 저장 오류가 계속되면 JSON으로도 백업할 수 있습니다.

### 공유 흐름 권한

Owner는 흐름이 저장된 `users/{uid}/diagrams/{id}` 경로의 사용자입니다. 승인된 Google 계정에 한해 Owner는 조회·수정·삭제와 역할 관리를, Editor는 조회·수정을, Viewer는 읽기 전용 열람을 할 수 있습니다. 역할은 로컬 편집에 적용되지 않습니다.

공유 목록은 `users/{memberUid}/diagramMemberships`에서 조회한 후 각 흐름 문서를 단건으로 읽습니다. 승인된 계정은 자신의 멤버십 목록만 조회할 수 있고, 소유자만 해당 흐름의 멤버십을 등록·변경·회수할 수 있습니다. 기존 흐름은 최초 공유 시 세대를 식별하는 `sharingKey`가 부여됩니다. 같은 ID로 흐름을 다시 만들더라도 이전 멤버십은 새 흐름에 적용되지 않습니다. 공유 화면의 초대와 수락은 별도 단계에서 연결합니다.

### 배포 순서와 UID 등록

개발과 운영 프로젝트 각각에서 **Firestore 규칙·인덱스 적용 → 허용 UID 등록 → 클라우드 활성화 및 Vercel 배포** 순서로 진행합니다. 빌드 환경에서 `VITE_FIREBASE_CLOUD_ENABLED`를 `true`로 설정하기 전까지는 기존 로컬 편집과 Google 로그인만 제공하며, 앱이 Firestore에 연결하지 않습니다. 이 변수는 배포 시점 제어용이고 실제 접근 권한은 Firestore 규칙이 검사합니다.

1. 대상 프로젝트에 Firestore를 활성화합니다. 프로젝트 ID를 확인한 뒤 저장소 루트에서 규칙과 인덱스를 적용합니다.

   ```sh
   npx --yes --ignore-scripts firebase-tools@15.37.0 deploy --only firestore:rules,firestore:indexes --project "$MONEY_FLOW_FIREBASE_PROJECT_ID"
   ```

2. Firebase Console의 **Authentication → Users**에서 허용할 계정의 UID를 확인합니다. 목록에 계정이 없으면 대상 환경에서 Google로 로그인한 뒤 확인합니다.
3. **Firestore Database → Data**에서 `cloudAccess` 컬렉션에 문서를 추가합니다. **문서 ID**는 해당 UID이고, 필드는 **`enabled`**, 타입은 **boolean**, 값은 **`true`**입니다. 프로젝트마다 해당 프로젝트의 UID를 사용합니다.
4. Vercel에서 `VITE_FIREBASE_CLOUD_ENABLED=true`를 Config 변수로 등록하고 해당 환경을 배포합니다. `dev`는 Preview에서 `dev` 브랜치를 지정하고, `main`은 Production에 설정합니다. 승인된 계정으로 두 기기에서 저장·열기·수정을 확인합니다. 미승인 계정에는 로그인 후 승인 필요 안내가 표시됩니다.

문서가 없거나 `enabled`가 `true`가 아니면 Firestore가 개인 흐름의 읽기와 쓰기를 거부합니다. 계정의 권한을 회수하려면 Firebase Console에서 해당 항목을 삭제하거나 `false`로 바꿉니다. 흐름 데이터는 보존되고 작동 중인 앱에는 연결 상태에서 승인 변경이 반영됩니다. UID 등록과 변경에 앱 재배포는 필요하지 않습니다.

로컬 에뮬레이터에서는 미승인·다른 계정·비로그인 접근 거부, 클라이언트의 허용 목록 변경 거부, 권한 회수, 문서 크기 제한과 버전 충돌을 검증합니다. Java 21과 Node 24가 있는 환경에서 다음을 실행합니다.

```sh
npx --yes --ignore-scripts firebase-tools@15.37.0 emulators:exec --only firestore --project demo-money-flow "node --test tests/firestoreRules.mjs"
```

## 설정 후 확인

- 로그아웃 상태에서 `/#cloud`로 직접 이동하면 로그인 안내만 표시된다.
- Google 로그인 창을 닫으면 취소 안내가, 팝업을 차단하면 실패 안내와 재시도 방법이 표시된다.
- 로그인한 뒤 같은 브라우저에서 새로고침하면 로그인 상태가 복원된다. 로그아웃하고 다시 새로고침하면 로그인 안내가 표시된다.
- 로그인한 뒤 **내 흐름 → 이 브라우저에서 가져오기**로 기존 로컬 흐름을 복사하고 수정할 수 있다. 공개 공유 링크는 로그인 없이 열린다.

자동 브라우저 테스트는 Firebase 미설정 상태와 테스트용 인증 모듈로 설정된 상태를 각각 확인한다. 실제 Google 계정 로그인은 구성된 비운영 환경에서 확인한다.
