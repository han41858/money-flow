import { useState, type ReactNode } from 'react';
import { acceptCloudInvitation } from '../diagrams/library';
import { parseInvite } from './inviteLink';

export function InvitationPage({
  hash,
  email,
  signOut,
  signingOut,
  feedback,
}: {
  hash: string;
  email: string;
  signOut: () => void;
  signingOut: boolean;
  feedback: ReactNode;
}) {
  const invite = parseInvite(hash);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  return (
    <main className="library-start cloud-page centered-cloud-page">
      <h1>흐름 초대</h1>
      <p>{email}</p>
      {(!invite || error) && (
        <p role="alert">
          사용할 수 없는 초대입니다. 링크와 로그인 계정을 확인하세요.
        </p>
      )}
      {invite && (
        <button
          disabled={busy || signingOut}
          onClick={async () => {
            setBusy(true);
            setError(false);
            if (await acceptCloudInvitation(invite, email)) location.hash = '';
            else setError(true);
            setBusy(false);
          }}
        >
          초대 수락
        </button>
      )}
      <button disabled={busy || signingOut} onClick={signOut}>
        로그아웃
      </button>
      {feedback}
      <a className="cloud-link" href="#">
        내 자금 흐름
      </a>
    </main>
  );
}
