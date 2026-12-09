import { lazy, useEffect, useState } from 'react';
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import { cloudAuth, loginIssue } from './firebase';
import { cloudSyncEnabled, firebaseConfigured } from './firebaseConfig';
import {
  saveBeforeLeaving,
  selectCloud,
  useLibrary,
} from '../diagrams/library';
import { useHomeStartup } from '../../app/HomeStartup';
import { Logo } from '../../app/Logo';
import { InvitationPage } from '../sharing/InvitationPage';
import { parseDiagramHash } from '../sharing/diagramLink';

const CloudDiagramPage = lazy(() => import('../sharing/CloudDiagramPage'));

const App = lazy(() =>
  import('../../app/App').then((m) => ({ default: m.App })),
);
const SharedPage = lazy(() =>
  import('../sharing/SharedPage').then((m) => ({ default: m.SharedPage })),
);

function GoogleGlyph() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path
        fill="#4285F4"
        d="M43.61 24.46c0-1.36-.12-2.66-.34-3.92H24v7.42h11a9.4 9.4 0 0 1-4.08 6.16v5.07h6.61c3.86-3.56 6.08-8.8 6.08-14.73Z"
      />
      <path
        fill="#34A853"
        d="M24 44c5.51 0 10.13-1.83 13.51-4.96l-6.61-5.07a12.32 12.32 0 0 1-18.34-6.37H5.71v5.24A20 20 0 0 0 24 44Z"
      />
      <path
        fill="#FBBC05"
        d="M12.56 27.6a12 12 0 0 1 0-7.2v-5.24H5.71a20 20 0 0 0 0 17.68l6.85-5.24Z"
      />
      <path
        fill="#EA4335"
        d="M24 11.92c2.98 0 5.65 1.03 7.75 3.05l5.81-5.81A19.3 19.3 0 0 0 24 4 20 20 0 0 0 5.71 15.16l6.85 5.24C14.2 15.48 18.74 11.92 24 11.92Z"
      />
    </svg>
  );
}

type Session = { auth: Auth; user: User | null };
type CloudAccess = 'checking' | 'approved' | 'denied' | 'failed';
type CloudStage = 'module' | 'access-check' | 'storage';
type CloudFailure = { stage: CloudStage; code?: string };

const failureText: Record<CloudStage, string> = {
  module:
    '개인 클라우드 기능을 불러오지 못했습니다. 새로고침 후 다시 시도하세요.',
  'access-check':
    '개인 클라우드 사용 권한을 확인할 수 없습니다. 새로고침 후 다시 시도하세요.',
  storage:
    '개인 클라우드 저장소를 준비하지 못했습니다. 새로고침 후 다시 시도하세요.',
};

// Only a Firebase-style error code is kept: messages and stacks can hold
// paths, UIDs or e-mail addresses.
function safeErrorCode(error: unknown) {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[a-z]+(?:[-/][a-z]+)*$/.test(code)
    ? code.slice(0, 64)
    : undefined;
}

type CloudPageProps = {
  home?: boolean;
  sharedUrl?: string;
  invitationHash?: string;
  diagramHash?: string;
};

function CloudSession({
  home,
  sharedUrl,
  invitationHash,
  diagramHash,
}: CloudPageProps) {
  const [session, setSession] = useState<Session | null>(null);
  const [failed, setFailed] = useState(false);
  const [access, setAccess] = useState<CloudAccess>('checking');
  const [failure, setFailure] = useState<CloudFailure | null>(null);
  const cloudUid = useLibrary((s) => s.cloudUid);
  const busy = useLibrary((s) => s.busy);
  const [pending, setPending] = useState<'login' | 'logout' | null>(null);
  const [issue, setIssue] = useState<ReturnType<typeof loginIssue> | null>(
    null,
  );

  useEffect(() => {
    let active = true;
    let authVersion = 0;
    let unsubscribe: (() => void) | undefined;
    let unwatchAccess: (() => void) | undefined;
    void Promise.resolve()
      .then(() => {
        if (!active) return;
        const auth = cloudAuth();
        unsubscribe = onAuthStateChanged(
          auth,
          (user) => {
            if (!active) return;
            const version = ++authVersion;
            unwatchAccess?.();
            setAccess('checking');
            setFailure(null);
            setSession({ auth, user });
            const uid = user?.uid;
            void selectCloud(null);
            if (!uid || !cloudSyncEnabled) {
              return;
            }
            const current = () =>
              active &&
              authVersion === version &&
              auth.currentUser?.uid === uid;
            const fail = (stage: CloudStage) => (error: unknown) => {
              if (!current()) return;
              const next: CloudFailure = { stage, code: safeErrorCode(error) };
              console.warn('Money Flow personal cloud failed', next);
              setFailure(next);
              setAccess('failed');
              void selectCloud(null);
            };
            // Keep the module namespace whole. Destructuring it in a then()
            // that also takes a rejection handler left watchCloudAccess
            // undefined in the cloud session test bundle.
            void import('../../lib/storage/cloud').then((cloud) => {
              if (!current()) return;
              const { cloudStorage, watchCloudAccess } = cloud;
              const approve = () => {
                let storage;
                try {
                  storage = cloudStorage(auth.app, uid);
                } catch (error) {
                  fail('storage')(error);
                  return;
                }
                setAccess('approved');
                void selectCloud(storage, fail('storage')).catch(
                  fail('storage'),
                );
              };
              try {
                unwatchAccess = watchCloudAccess(
                  auth.app,
                  uid,
                  (approved) => {
                    if (!current()) return;
                    if (approved) {
                      approve();
                      return;
                    }
                    setAccess('denied');
                    void selectCloud(null);
                  },
                  fail('access-check'),
                );
              } catch (error) {
                fail('access-check')(error);
              }
            }, fail('module'));
          },
          () => {
            if (active) setFailed(true);
          },
        );
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      unsubscribe?.();
      unwatchAccess?.();
    };
  }, []);

  async function changeSession({ auth, user }: Session) {
    if (pending) return;
    setIssue(null);
    setPending(user ? 'logout' : 'login');
    try {
      if (user) {
        if (await saveBeforeLeaving()) await signOut(auth);
      } else await signInWithPopup(auth, new GoogleAuthProvider());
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

  const user = session?.user;
  const connected =
    !failed && access === 'approved' && Boolean(user && user.uid === cloudUid);
  const showSessionNotice =
    failed ||
    (session !== null &&
      (!user ||
        !cloudSyncEnabled ||
        access === 'denied' ||
        access === 'failed'));
  // A connected home is ready only when App has a list, an editor, or an error.
  const startingHome = useHomeStartup(showSessionNotice);
  const feedback = (
    <>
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

  const signIn = session && !user && (
    <button
      className="google-sign-in"
      disabled={pending !== null}
      onClick={() => void changeSession(session)}
    >
      <GoogleGlyph /> Google로 로그인
    </button>
  );
  const shownFailure =
    access === 'failed' ? (failure ?? { stage: 'access-check' }) : null;
  const accessIssue = shownFailure ? (
    <p
      role="alert"
      data-cloud-stage={shownFailure.stage}
      data-firebase-code={shownFailure.code}
    >
      {failureText[shownFailure.stage]}
      {shownFailure.code && ` (오류 코드: ${shownFailure.code})`}
    </p>
  ) : (
    <p role="alert">이 계정은 개인 클라우드 사용 승인이 필요합니다.</p>
  );

  if (sharedUrl) {
    return (
      <SharedPage
        key={sharedUrl}
        url={sharedUrl}
        copyEnabled={connected}
        headerAction={
          connected ? undefined : (
            <div className="snapshot-copy-access">
              {failed ? (
                <p role="alert">
                  인증을 시작할 수 없습니다. 새로고침 후 다시 시도하세요.
                </p>
              ) : session &&
                user &&
                (access === 'denied' || access === 'failed') ? (
                <>
                  {accessIssue}
                  <button
                    disabled={busy || pending !== null}
                    onClick={() => void changeSession(session)}
                  >
                    로그아웃
                  </button>
                </>
              ) : signIn ? (
                <>
                  <p>로그인하면 내 자금 흐름으로 복사할 수 있습니다.</p>
                  {signIn}
                </>
              ) : null}
              {feedback}
            </div>
          )
        }
      />
    );
  }

  if (connected && session && user) {
    const target = diagramHash ? parseDiagramHash(diagramHash) : null;
    if (target) {
      return (
        <CloudDiagramPage
          key={JSON.stringify([user.uid, target.ownerId, target.diagramId])}
          app={session.auth.app}
          uid={user.uid}
          {...target}
          accountAction={
            <div className="cloud-account-actions">
              <a className="cloud-link" href="#">
                내 자금 흐름
              </a>
              <button
                disabled={busy || pending !== null}
                onClick={() => void changeSession(session)}
              >
                로그아웃
              </button>
              {feedback}
            </div>
          }
        />
      );
    }
    if (invitationHash) {
      return (
        <InvitationPage
          key={user.uid + invitationHash}
          hash={invitationHash}
          email={user.email ?? ''}
          signOut={() => void changeSession(session)}
          signingOut={pending !== null}
          feedback={feedback}
        />
      );
    }
    return (
      <section aria-label="개인 클라우드 계정">
        <App
          key={user?.uid}
          accountAction={
            <div className="cloud-account-actions">
              <button
                disabled={busy || pending !== null}
                onClick={() => void changeSession(session)}
              >
                로그아웃
              </button>
              {feedback}
            </div>
          }
        />
      </section>
    );
  }

  if (startingHome && !showSessionNotice) return null;

  const openingPersonalCloud =
    !failed &&
    user &&
    cloudSyncEnabled &&
    !diagramHash &&
    !invitationHash &&
    access !== 'denied';
  let pageClass = 'library-start cloud-page';
  if (home && !failed && signIn) {
    pageClass += ' home-sign-in';
  } else if (openingPersonalCloud) {
    pageClass += ' personal-cloud-status';
  }
  return (
    <main className={pageClass}>
      <h1 className="start-brand">
        <span className="logo-tile">
          <Logo size={30} />
        </span>{' '}
        {diagramHash
          ? '공유 흐름'
          : invitationHash
            ? '흐름 초대'
            : 'Money Flow'}
      </h1>
      {failed ? (
        <p role="alert">
          인증을 시작할 수 없습니다. 새로고침 후 다시 시도하세요.
        </p>
      ) : session && user && !cloudSyncEnabled ? (
        <>
          <p>이 환경에서는 클라우드 동기화가 아직 활성화되지 않았습니다.</p>
          <button
            disabled={pending !== null}
            onClick={() => void changeSession(session)}
          >
            로그아웃
          </button>
          {feedback}
        </>
      ) : session && user && (access === 'denied' || access === 'failed') ? (
        <>
          {accessIssue}
          <button
            disabled={busy || pending !== null}
            onClick={() => void changeSession(session)}
          >
            로그아웃
          </button>
          {feedback}
        </>
      ) : !session || user ? (
        <p role="status">
          {user ? '개인 클라우드를 여는 중…' : '로그인 상태 확인 중…'}
        </p>
      ) : (
        <>
          {signIn}
          {feedback}
        </>
      )}
    </main>
  );
}

export default function CloudPage(props: CloudPageProps) {
  if (props.diagramHash) {
    const message = !parseDiagramHash(props.diagramHash)
      ? '공유 링크 형식이 올바르지 않습니다.'
      : !cloudSyncEnabled || !firebaseConfigured
        ? '이 환경에서는 클라우드 공유 링크를 열 수 없습니다.'
        : null;
    if (message) {
      return (
        <main className="library-start cloud-page">
          <h1>공유 흐름</h1>
          <p role="alert">{message}</p>
          <a className="cloud-link" href="#">
            홈으로 돌아가기
          </a>
        </main>
      );
    }
  }
  if (firebaseConfigured) return <CloudSession {...props} />;
  return (
    <main className="library-start cloud-page">
      <h1>개인 클라우드</h1>
      <p>이 환경에서는 Google 로그인이 설정되지 않았습니다.</p>
      <a className="cloud-link" href="#">
        로컬 편집으로 돌아가기
      </a>
    </main>
  );
}
