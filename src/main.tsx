import {
  StrictMode,
  lazy,
  Suspense,
  useCallback,
  useState,
  useSyncExternalStore,
} from 'react';
import { HomeLoading, HomeStartupContext } from './app/HomeStartup';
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
  const shared = hash.startsWith('#share');
  const invitation = hash.startsWith('#invite=');
  const diagram = isDiagramHash(hash);
  const home = !shared && !invitation && !diagram && hash !== '#cloud';
  const [homeReady, setHomeReady] = useState(false);
  const finishHome = useCallback(() => setHomeReady(true), []);
  const startingHome = home && !homeReady;

  return (
    <HomeStartupContext.Provider value={startingHome ? finishHome : null}>
      {/* Keep the status mounted while the stages inside Suspense change. */}
      {startingHome && <HomeLoading />}
      <Suspense
        fallback={
          startingHome ? null : <main role="status">화면을 여는 중…</main>
        }
      >
        {diagram || cloudSyncEnabled ? (
          <CloudPage
            home={home}
            sharedUrl={shared ? url : undefined}
            invitationHash={invitation ? hash : undefined}
            diagramHash={diagram ? hash : undefined}
          />
        ) : shared ? (
          <SharedPage key={url} url={url} />
        ) : hash === '#cloud' ? (
          <CloudPage />
        ) : (
          <App />
        )}
      </Suspense>
    </HomeStartupContext.Provider>
  );
}

if (cloudSyncEnabled) deleteLocalFlowDatabase();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
