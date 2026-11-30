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
  useEffect(() => {
    let active = true;
    const key = ownerId === uid ? diagramId : `${ownerId}/${diagramId}`;
    void import('../../lib/storage/cloud')
      .then(({ cloudStorage }) => {
        if (active) return cloudStorage(app, uid).openDiagram(key);
      })
      .then((opened) => {
        if (active && opened) setResult(opened.diagram);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setResult(
          (error as { code?: string } | null)?.code === 'permission-denied'
            ? '이 흐름을 열 수 있는 권한이 없습니다.'
            : '공유 흐름을 열 수 없습니다. 링크와 네트워크 연결을 확인하세요.',
        );
      });
    return () => {
      active = false;
    };
  }, [app, uid, ownerId, diagramId]);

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
    <main className="library-start cloud-page">
      <h1>공유 흐름</h1>
      {result ? (
        <p role="alert">{result}</p>
      ) : (
        <p role="status">공유 흐름을 여는 중…</p>
      )}
      {accountAction}
    </main>
  );
}
