import { useEffect, useState } from 'react';
import type { Invitation, InviteRole } from '../../lib/storage/cloudInvites';
import {
  changeCloudInvitation,
  createCloudInvitation,
  listCloudInvitations,
} from '../diagrams/library';
import { invitationHref } from './inviteLink';

export function InvitationPanel({ id, owner }: { id: string; owner: string }) {
  const [rows, setRows] = useState<Invitation[] | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<InviteRole>('viewer');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');

  useEffect(() => {
    let active = true;
    void listCloudInvitations(id).then(
      (rows) => {
        if (active) setRows(rows);
      },
      () => {
        if (active) setError('초대 목록을 불러올 수 없습니다.');
      },
    );
    return () => {
      active = false;
    };
  }, [id]);

  async function update(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await work();
      setRows(await listCloudInvitations(id));
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : '초대 설정을 변경할 수 없습니다.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="document-actions invitation-panel">
      <h3>사용자 초대</h3>
      <p>상대가 Google 로그인에 사용하는 이메일 주소를 그대로 입력하세요.</p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void update(async () => {
            await createCloudInvitation(id, email, role);
            setEmail('');
          });
        }}
      >
        <label className="field">
          Google 계정 이메일
          <input
            type="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </label>
        <label className="field">
          역할
          <select
            value={role}
            onChange={(event) => setRole(event.target.value as InviteRole)}
          >
            <option value="viewer">열람자</option>
            <option value="editor">편집자</option>
          </select>
        </label>
        <button disabled={busy || rows === null}>초대 만들기</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {rows?.length ? (
        <ul className="invitation-list">
          {rows.map((invite) => {
            const link = invitationHref({
              ownerId: owner,
              diagramId: id,
              token: invite.token,
            });
            return (
              <li key={invite.token}>
                <span>
                  {invite.email} · {invite.memberId ? '수락됨' : '수락 대기'}
                </span>
                <label className="field">
                  {invite.email} 역할
                  <select
                    disabled={busy}
                    value={invite.role}
                    onChange={(event) => {
                      const next = event.target.value as InviteRole;
                      void update(() =>
                        changeCloudInvitation(id, invite, next),
                      );
                    }}
                  >
                    <option value="viewer">열람자</option>
                    <option value="editor">편집자</option>
                  </select>
                </label>
                {!invite.memberId && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(link);
                        setCopied(invite.token);
                      } catch {
                        setCopied('');
                        setError(
                          '링크를 복사할 수 없습니다. 아래 주소를 직접 복사하세요.',
                        );
                      }
                    }}
                  >
                    {copied === invite.token ? '복사 완료' : '초대 링크 복사'}
                  </button>
                )}
                {!invite.memberId && (
                  <input
                    aria-label={invite.email + ' 초대 링크'}
                    readOnly
                    value={link}
                  />
                )}
                <button
                  disabled={busy}
                  type="button"
                  onClick={() =>
                    void update(() => changeCloudInvitation(id, invite, null))
                  }
                >
                  {invite.memberId ? '공유 해제' : '초대 취소'}
                </button>
              </li>
            );
          })}
        </ul>
      ) : rows === null && !error ? (
        <p role="status">초대 목록을 여는 중…</p>
      ) : null}
    </section>
  );
}
