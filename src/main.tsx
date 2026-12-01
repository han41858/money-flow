import { StrictMode, lazy, Suspense, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { cloudSyncEnabled } from './features/auth/firebaseConfig';
import { isDiagramHash } from './features/sharing/diagramLink';
import { deleteLocalFlowDatabase } from './lib/storage/localDatabase';

const App = lazy(() => import('./app/App').then((m) => ({ default: m.App })));
const CloudPage = lazy(() => import('./features/auth/CloudPage'));
const SharedPage = lazy(() =>
  import('./features/sharing/SharedPage').then((m) => ({
    default: m.SharedPage,
  })),
);

function subscribe(listener: () => void) {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
}

function Root() {
  const url = useSyncExternalStore(subscribe, () => location.href);
  const { hash } = new URL(url);
  return (
    <Suspense fallback={<main role="status">화면을 여는 중…</main>}>
      {isDiagramHash(hash) || cloudSyncEnabled ? (
        <CloudPage
          sharedUrl={hash.startsWith('#share') ? url : undefined}
          invitationHash={hash.startsWith('#invite=') ? hash : undefined}
          diagramHash={isDiagramHash(hash) ? hash : undefined}
        />
      ) : hash.startsWith('#share') ? (
        <SharedPage key={url} url={url} />
      ) : hash === '#cloud' ? (
        <CloudPage />
      ) : (
        <App />
      )}
    </Suspense>
  );
}

if (cloudSyncEnabled) deleteLocalFlowDatabase();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
