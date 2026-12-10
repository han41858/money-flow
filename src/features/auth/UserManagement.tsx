import { ArrowLeft, UserPlus } from 'lucide-react';
import { Logo } from '../../app/Logo';
import { RolePicker } from '../../components/RolePicker';
import type { FirebaseApp } from 'firebase/app';
import { useEffect, useState, type ReactNode } from 'react';
import {
  changeServiceUser,
  registerServiceUser,
  ServiceUserError,
  watchServiceUsers,
  type ServiceUser,
} from '../../lib/storage/serviceUsers';

const roleOptions = { user: '일반 사용자', admin: '관리자' } as const;

const writeIssues = {
  invalid: '올바른 이메일 주소를 입력하세요.',
  duplicate: '이미 등록된 이메일입니다.',
  self: '본인 계정의 권한은 변경할 수 없습니다.',
  missing: '등록된 계정을 찾을 수 없습니다.',
};

export default function UserManagement({
  app,
  uid,
  email,
  logout,
  feedback,
}: {
  app: FirebaseApp;
  uid: string;
  email: string;
  logout: ReactNode;
  feedback: ReactNode;
}) {
  const [rows, setRows] = useState<ServiceUser[] | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState('');
  const [input, setInput] = useState('');
  const [pending, setPending] = useState(false);
  const [issue, setIssue] = useState('');
  useEffect(() => {
    const fail = () => {
      setRows(null);
      setListFailed(true);
    };
    try {
      return watchServiceUsers(app, setRows, fail);
    } catch {
      fail();
    }
  }, [app, attempt]);

  const actor = { uid, email };
  const matching = rows?.filter((row) =>
    row.email.includes(search.trim().toLowerCase()),
  );
  async function write(operation: () => Promise<void>) {
    if (pending || !rows) return;
    setIssue('');
    setPending(true);
    try {
      await operation();
    } catch (error) {
      setIssue(
        error instanceof ServiceUserError
          ? writeIssues[error.issue]
          : '변경을 저장하지 못했습니다. 연결과 권한을 확인하세요. 보호된 관리자 계정은 변경할 수 없습니다.',
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="library-start cloud-home user-management">
      <header className="startup-header">
        <h1 className="start-brand">
          <span className="logo-tile">
            <Logo size={30} />
          </span>
          사용자 관리
        </h1>
        <div className="cloud-account-actions">
          <a className="account-button" href="#">
            <ArrowLeft size={14} aria-hidden="true" /> 내 자금 흐름
          </a>
          {logout}
          {feedback}
        </div>
      </header>
      <section className="user-panel" aria-label="계정 등록">
        <form
          className="user-registration"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void write(async () => {
              await registerServiceUser(app, actor, input);
              setInput('');
            });
          }}
        >
          <label className="user-field">
            등록할 이메일
            <input
              type="email"
              value={input}
              disabled={pending}
              onChange={(event) => setInput(event.target.value)}
            />
          </label>
          <button className="startup-new-flow" disabled={!rows || pending}>
            <UserPlus size={16} aria-hidden="true" /> 이메일 추가
          </button>
        </form>
        {pending && <p role="status">변경을 저장하는 중…</p>}
        {issue && <p role="alert">{issue}</p>}
      </section>
      <section className="user-panel" aria-label="등록된 계정">
        {listFailed ? (
          <div>
            <p role="alert">사용자 목록을 불러오지 못했습니다.</p>
            <button
              onClick={() => {
                setListFailed(false);
                setAttempt((current) => current + 1);
              }}
            >
              다시 시도
            </button>
          </div>
        ) : !matching ? (
          <p role="status">사용자 목록을 불러오는 중…</p>
        ) : (
          <>
            <label className="user-field">
              이메일 검색
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            {matching.length ? (
              <ul aria-label="사용자 목록" className="user-list">
                {matching.map((row) => {
                  const self = row.email === email;
                  return (
                    <li key={row.email} className="user-row">
                      <span className="user-email">
                        {row.email}
                        {self && ' (본인)'}
                      </span>
                      <div className="user-controls">
                        <RolePicker
                          label={`${row.email} 역할`}
                          role={row.role}
                          options={roleOptions}
                          disabled={pending || self}
                          onChange={(role) => {
                            if (!self)
                              void write(() =>
                                changeServiceUser(app, actor, row.email, {
                                  role,
                                }),
                              );
                          }}
                        />
                        <span
                          className="user-status"
                          data-enabled={row.enabled}
                        >
                          {row.enabled ? '활성' : '비활성'}
                        </span>
                        <button
                          type="button"
                          disabled={pending || self}
                          onClick={() => {
                            if (!self)
                              void write(() =>
                                changeServiceUser(app, actor, row.email, {
                                  enabled: !row.enabled,
                                }),
                              );
                          }}
                        >
                          {row.enabled ? '비활성화' : '활성화'}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p>표시할 이메일이 없습니다.</p>
            )}
          </>
        )}
      </section>
    </main>
  );
}
