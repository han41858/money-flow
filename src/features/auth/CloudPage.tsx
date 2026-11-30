import { useEffect, useState } from 'react';
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import { cloudAuth, firebaseConfigured, loginIssue } from './firebase';

type Session = { auth: Auth; user: User | null };

function CloudSession() {
  const [session, setSession] = useState<Session | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState<'login' | 'logout' | null>(null);
  const [issue, setIssue] = useState<ReturnType<typeof loginIssue> | null>(
    null,
  );

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;
    void Promise.resolve()
      .then(() => {
        if (!active) return;
        const auth = cloudAuth();
        unsubscribe = onAuthStateChanged(auth, (user) => {
          if (active) setSession({ auth, user });
        });
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  async function changeSession({ auth, user }: Session) {
    if (pending) return;
    setIssue(null);
    setPending(user ? 'logout' : 'login');
    try {
      if (user) await signOut(auth);
      else await signInWithPopup(auth, new GoogleAuthProvider());
    } catch (error) {
      setIssue(
        user
          ? {
              text: '로그아웃에 실패했습니다. 다시 시도하세요.',
              cancelled: false,
            }
          : loginIssue(error),
      );
    } finally {
      setPending(null);
    }
  }

  if (failed) {
    return (
      <p role="alert">
        인증을 시작할 수 없습니다. 새로고침 후 다시 시도하세요.
      </p>
    );
  }
  if (!session) return <p role="status">로그인 상태 확인 중…</p>;

  return (
    <>
      {session.user ? (
        <section aria-label="개인 클라우드 계정">
          <p>Google 계정으로 로그인되었습니다.</p>
          <p>클라우드 다이어그램 저장과 동기화는 아직 제공되지 않습니다.</p>
        </section>
      ) : (
        <p>개인 클라우드를 이용하려면 Google 계정으로 로그인하세요.</p>
      )}
      <button
        disabled={pending !== null}
        onClick={() => void changeSession(session)}
      >
        {session.user ? '로그아웃' : 'Google로 로그인'}
      </button>
      {pending && (
        <p role="status">
          {pending === 'login'
            ? 'Google 로그인 창에서 계속하세요.'
            : '로그아웃 중…'}
        </p>
      )}
      {issue && <p role={issue.cancelled ? 'status' : 'alert'}>{issue.text}</p>}
    </>
  );
}

export default function CloudPage() {
  return (
    <main className="library-start cloud-page">
      <h1>개인 클라우드</h1>
      {firebaseConfigured ? (
        <CloudSession />
      ) : (
        <p>이 환경에서는 Google 로그인이 설정되지 않았습니다.</p>
      )}
      <a className="cloud-link" href="#">
        로컬 편집으로 돌아가기
      </a>
    </main>
  );
}
