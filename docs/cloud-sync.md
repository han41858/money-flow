# 클라우드 동기화와 복구 / Cloud sync and recovery

## 한국어

- Firebase가 설정된 환경은 앱을 열 때 로그인·승인 여부와 관계없이 현재 주소의 로컬 흐름 IndexedDB(`money-flow`)를 삭제합니다. `localhost`에서 설정을 켜고 앱을 열면 같은 주소의 로컬 개발 데이터도 삭제됩니다. Firebase 미설정 실행의 로컬 저장, Firebase 로그인 상태, 같은 탭의 클라우드 임시본은 이 삭제의 영향을 받지 않습니다.
- 보관이 필요한 로컬 흐름은 이 변경이 배포되기 전 버전에서 **JSON 파일 다운로드**로 백업하세요. 배포 후 승인된 계정으로 로그인하고 클라우드의 **JSON 가져오기**로 옮기세요.

- 이미 열린 흐름은 오프라인에서도 편집할 수 있습니다. 변경은 현재 브라우저 탭에 계정별 임시본으로 남고, 다시 연결되면 열었을 때의 버전과 서버 버전을 비교합니다. 임시본은 탭을 닫은 뒤에도 남는 백업이 아닙니다.
- 다른 기기가 먼저 저장했다면 자동 저장을 멈춥니다. 현재 작업을 복사본이나 JSON 파일로 보존한 뒤 최신 저장본을 열 수 있습니다. 임시 저장 공간이 부족하다는 안내가 나오면 페이지를 떠나기 전에 JSON으로 백업하세요.
- 공유 흐름의 조회 권한이 회수되면 열린 공유 링크에서도 내용이 숨겨집니다. 일시적인 연결 문제로 조회가 실패하면 연결을 확인하고 **다시 시도**를 선택하세요.
- 로그아웃하면 이전 계정의 클라우드 흐름이 표시되지 않습니다.

## English

- Opening the app with Firebase configured deletes the local-flow IndexedDB database (`money-flow`) for the current origin, whether or not you are signed in or approved. Enabling Firebase on `localhost` also deletes local development flows saved on the same origin. This cleanup does not affect local storage in runs without Firebase, Firebase sign-in state, or cloud drafts in the current tab.
- Before this change is deployed, use **JSON 파일 다운로드** (Download JSON) in the previous version to back up any local flows you want to keep. After deployment, sign in with an approved account and use **JSON 가져오기** (Import JSON) in the cloud to move those flows.

- You can edit an already open flow while offline. Changes are kept as an account-specific draft in the current browser tab. On reconnect, the original revision is checked against the server before saving. A draft is not a backup that survives closing the tab.
- If another device saved first, automatic saving pauses. Preserve your work as a copy or a JSON file before opening the latest saved version. If browser draft storage is full, export JSON before leaving the page.
- If view access is revoked, the flow is hidden even if its shared link is already open. For a temporary connection failure, check the connection and select **다시 시도** (Retry).
- Signing out hides the previous account’s cloud flows.
