import { StrictMode, lazy, Suspense, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { cloudSyncEnabled } from './features/auth/firebaseConfig';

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
  const { hash, searchParams } = new URL(url);
  const local = searchParams.get('mode') === 'local';
  return (
    <Suspense fallback={<main role="status">화면을 여는 중…</main>}>
      {cloudSyncEnabled && !local ? (
        <CloudPage
          sharedUrl={hash.startsWith('#share') ? url : undefined}
          invitationHash={hash.startsWith('#invite=') ? hash : undefined}
        />
      ) : hash.startsWith('#share') ? (
        <SharedPage key={url} url={url} />
      ) : hash === '#cloud' && !local ? (
        <CloudPage />
      ) : (
        <App />
      )}
    </Suspense>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
