import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
} from 'react';

const messageDelay = 800;

export const HomeStartupContext = createContext<(() => void) | null>(null);

export function useHomeStartup(ready: boolean) {
  const finish = useContext(HomeStartupContext);
  useLayoutEffect(() => {
    if (ready) finish?.();
  }, [finish, ready]);
  return finish !== null;
}

export function HomeLoading() {
  const [startedAt] = useState(() => performance.now());
  const [showMessage, setShowMessage] = useState(false);

  useEffect(() => {
    const remaining = messageDelay - (performance.now() - startedAt);
    const timer = window.setTimeout(() => setShowMessage(true), remaining);
    return () => window.clearTimeout(timer);
  }, [startedAt]);

  return (
    <main className="home-loading">
      <div className="home-loading-status" role="status">
        <span className="home-loading-spinner" aria-hidden="true" />
        <span
          className={
            showMessage ? 'home-loading-message' : 'home-loading-sr-only'
          }
        >
          {showMessage ? '내 자금 흐름을 불러오는 중…' : '불러오는 중'}
        </span>
      </div>
    </main>
  );
}
