# 공통 엔진용 Vercel 프리뷰

`preview-request.yml`에서 권한 없이 요청하고, 기본 브랜치의 `vercel-preview.yml`이 같은 저장소 PR의 현재 HEAD를 다시 확인해 프리뷰를 배포합니다. GitHub Deployment 환경은 `Preview`입니다. Deployment SHA와 최신 상태의 `success`, HTTPS `environment_url`을 확인합니다.

기존 배포는 `money-flow-<배포 ID>-han41858.vercel.app` 주소를 씁니다. 공통 엔진 v2의 `preview.host`는 정확히 일치하는 호스트 또는 그 하위 도메인만 허용하므로 이 주소들에 공통으로 적용할 프로젝트 전용 호스트가 확인되지 않았습니다. `vercel.app` 전체를 허용하면 다른 프로젝트도 일치합니다. 활성화 전에는 해당 커밋에 고정된 프리뷰 URL을 프로젝트 전용 도메인에서 제공하는 방법을 확정해야 합니다.

전환 후 이슈의 `preview`를 제거하면 권한과 게시 시각을 확인합니다. 확인 대상은 현재 HEAD와 Deployment입니다. 결과가 없거나 HEAD 또는 Deployment가 바뀌면 최신 링크를 확인해야 합니다. PR의 `preview`는 배포 요청에만 쓰며, 이슈의 `ai:manual-merge`는 프리뷰 확인 후에도 별도로 자동 머지를 막습니다.
