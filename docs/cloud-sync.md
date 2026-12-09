# 클라우드 동기화와 복구 / Cloud sync and recovery

## 한국어

- 흐름 편집·저장과 JSON 가져오기는 Google 로그인 및 계정 승인이 필요합니다. 기존 브라우저 흐름 데이터는 자동으로 삭제하거나 이전하지 않습니다. 기존 공개 스냅샷은 로그인 없이 읽을 수 있습니다.

- 이미 열린 흐름은 오프라인에서도 편집할 수 있습니다. 변경은 현재 브라우저 탭에 계정별 임시본으로 남고, 다시 연결되면 열었을 때의 버전과 서버 버전을 비교합니다. 임시본은 탭을 닫은 뒤에도 남는 백업이 아닙니다.
- 다른 기기가 먼저 저장했다면 자동 저장을 멈춥니다. 현재 작업을 복사본이나 JSON 파일로 보존한 뒤 최신 저장본을 열 수 있습니다. 임시 저장 공간이 부족하다는 안내가 나오면 페이지를 떠나기 전에 JSON으로 백업하세요.
- 공유 흐름의 조회 권한이 회수되면 열린 공유 링크에서도 내용이 숨겨집니다. 일시적인 연결 문제로 조회가 실패하면 연결을 확인하고 **다시 시도**를 선택하세요.
- 로그아웃하면 이전 계정의 클라우드 흐름이 표시되지 않습니다.

## English

- Editing, saving, and importing JSON require Google sign-in and account approval. Existing browser flow data is left intact and is not migrated automatically. Existing public snapshots remain readable without signing in.

- You can edit an already open flow while offline. Changes are kept as an account-specific draft in the current browser tab. On reconnect, the original revision is checked against the server before saving. A draft is not a backup that survives closing the tab.
- If another device saved first, automatic saving pauses. Preserve your work as a copy or a JSON file before opening the latest saved version. If browser draft storage is full, export JSON before leaving the page.
- If view access is revoked, the flow is hidden even if its shared link is already open. For a temporary connection failure, check the connection and select **다시 시도** (Retry).
- Signing out hides the previous account’s cloud flows.
