import { useEffect, useState, type ReactNode } from 'react';
import type { FirebaseApp } from 'firebase/app';
import type { Diagram } from '../../types/diagram';
import { SharedDiagram } from './SharedPage';

export default function CloudDiagramPage({
  app,
  uid,
  ownerId,
  diagramId,
  accountAction,
}: {
  app: FirebaseApp;
  uid: string;
  ownerId: string;
  diagramId: string;
  accountAction: ReactNode;
}) {
  const [result, setResult] = useState<Diagram | string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    let stop: (() => void) | undefined;
    let request = 0;
    let shownRevision: number | undefined;
    const key = ownerId === uid ? diagramId : `${ownerId}/${diagramId}`;
    const denied = '이 흐름을 열 수 있는 권한이 없습니다.';

    function fail(error: unknown) {
      if (!active) return;
      request++;
      shownRevision = undefined;
      setResult(
        (error as { code?: string } | null)?.code === 'permission-denied'
          ? denied
          : '공유 흐름을 열 수 없습니다. 링크와 네트워크 연결을 확인하세요.',
      );
    }

    void import('../../lib/storage/cloud')
      .then(({ cloudStorage }) => {
        if (!active) return;
        const storage = cloudStorage(app, uid);
        async function load() {
          const current = ++request;
          try {
            const opened = await storage.openDiagram(key);
            if (!active || current !== request) return;
            shownRevision = opened.revision;
            setResult(opened.diagram);
          } catch (error) {
            if (current === request) fail(error);
          }
        }
        void load();
        stop = storage.watch(({ revisions, pending }) => {
          if (!active || pending?.has(key)) return;
          const revision = revisions.get(key);
          if (revision === undefined) {
            // Invalidate reads started before the server reported removal.
            request++;
            shownRevision = undefined;
            setResult(denied);
          } else if (revision !== shownRevision) {
            void load();
          }
        }, fail);
      })
      .catch(fail);
    return () => {
      active = false;
      stop?.();
    };
  }, [app, uid, ownerId, diagramId, attempt]);

  if (result && typeof result !== 'string') {
    return (
      <SharedDiagram
        diagram={result}
        copyEnabled={false}
        headerAction={accountAction}
      />
    );
  }
  return (
    <main
      className={
        result
          ? 'library-start cloud-page'
          : 'library-start cloud-page centered-cloud-page'
      }
    >
      <h1>공유 흐름</h1>
      {result ? (
        <>
          <p role="alert">{result}</p>
          <button
            onClick={() => {
              setResult(null);
              setAttempt((value) => value + 1);
            }}
          >
            다시 시도
          </button>
        </>
      ) : (
        <p role="status">공유 흐름을 여는 중…</p>
      )}
      {accountAction}
    </main>
  );
}
