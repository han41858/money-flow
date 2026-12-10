import type { FirebaseApp } from 'firebase/app';
import { useEffect, useState, type ReactNode } from 'react';
import {
  changeServiceUser,
  registerServiceUser,
  ServiceUserError,
  watchServiceUsers,
  type ServiceUser,
} from '../../lib/storage/serviceUsers';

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
    <main className="library-start cloud-home">
      <header className="startup-header">
        <h1>사용자 관리</h1>
        <div className="cloud-account-actions">
          <a className="cloud-link" href="#">
            내 자금 흐름
          </a>
          {logout}
          {feedback}
        </div>
      </header>
      <div className="grid w-full min-w-0 max-w-3xl gap-4">
        <form
          className="flex flex-wrap items-end gap-2"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void write(async () => {
              await registerServiceUser(app, actor, input);
              setInput('');
            });
          }}
        >
          <label className="grid gap-1">
            등록할 이메일
            <input
              className="rounded border px-2 py-1"
              type="email"
              value={input}
              disabled={pending}
              onChange={(event) => setInput(event.target.value)}
            />
          </label>
          <button disabled={!rows || pending}>이메일 추가</button>
        </form>
        {pending && <p role="status">변경을 저장하는 중…</p>}
        {issue && <p role="alert">{issue}</p>}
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
            <label className="grid gap-1">
              이메일 검색
              <input
                className="rounded border px-2 py-1"
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            {matching.length ? (
              <ul aria-label="사용자 목록" className="grid gap-2">
                {matching.map((row) => {
                  const self = row.email === email;
                  return (
                    <li
                      key={row.email}
                      className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded border p-3"
                    >
                      <span className="break-all">
                        {row.email}
                        {self && ' (본인)'}
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          className="rounded border"
                          aria-label={`${row.email} 역할`}
                          value={row.role}
                          disabled={pending || self}
                          onChange={(event) => {
                            const role = event.target.value;
                            if (!self && (role === 'admin' || role === 'user'))
                              void write(() =>
                                changeServiceUser(app, actor, row.email, {
                                  role,
                                }),
                              );
                          }}
                        >
                          <option value="user">일반 사용자</option>
                          <option value="admin">관리자</option>
                        </select>
                        <span>{row.enabled ? '활성' : '비활성'}</span>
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
      </div>
    </main>
  );
}
