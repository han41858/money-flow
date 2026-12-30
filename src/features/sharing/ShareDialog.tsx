import { useRef, useState } from 'react';
import { useReactFlow } from '@xyflow/react';
import { Check, Copy, Share2, X } from 'lucide-react';
import { snapshot, exportFile, useLibrary } from '../diagrams/library';
import { diagramLink } from './diagramLink';
import { measuredSizes } from '../groups/geometry';
import { exportImage } from '../export/image';
import { exactAmount } from '../edges/money';
import { useModalDialog } from '../../lib/editing';

const summaryPreference = 'money-flow:export-monthly-summary';

function readSummaryPreference() {
  try {
    return localStorage.getItem(summaryPreference) !== 'false';
  } catch {
    return true;
  }
}

export function ShareDialog({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [diagram] = useState(snapshot);
  const [includeSummary, setIncludeSummary] = useState(readSummaryPreference);
  const cloudUid = useLibrary((s) => s.cloudUid);
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { getInternalNode } = useReactFlow();
  const names = new Map(diagram.nodes.map((n) => [n.id, n.name]));
  useModalDialog(dialog);

  async function run(action: () => Promise<void>) {
    setError('');
    setCopied(false);
    setBusy(true);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : '작업을 완료할 수 없습니다.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="library-dialog share-dialog"
      aria-labelledby="share-title"
      onCancel={close}
    >
      <div className="library-top">
        <h2 id="share-title">
          <Share2 size={20} />
          공유
        </h2>
        <button onClick={close} aria-label="공유 창 닫기">
          <X size={18} />
        </button>
      </div>
      <section>
        <h3>공유 링크</h3>
        <p>
          Google에 로그인하고 클라우드 사용 승인과 이 흐름의 접근 권한을 받은
          사람만 최신 저장본을 볼 수 있습니다. 링크를 만들어도 권한은 바뀌지
          않습니다.
        </p>
        <details>
          <summary>공유할 이름과 금액 확인</summary>
          <ul>
            {diagram.nodes.map((n) => (
              <li key={n.id}>{n.name}</li>
            ))}
          </ul>
          <ul>
            {diagram.edges.map((e) => (
              <li key={e.id}>
                {names.get(e.source)} → {names.get(e.target)} · {exactAmount(e)}
              </li>
            ))}
          </ul>
        </details>
        {link && (
          <label className="field">
            읽기 전용 주소
            <input readOnly value={link} onFocus={(e) => e.target.select()} />
          </label>
        )}
        <div className="library-actions">
          {link ? (
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await navigator.clipboard.writeText(link);
                  setCopied(true);
                })
              }
            >
              {copied ? (
                <Check aria-hidden="true" />
              ) : (
                <Copy aria-hidden="true" />
              )}
              링크 복사
            </button>
          ) : (
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  if (!cloudUid)
                    throw new Error('개인 클라우드에 연결되지 않았습니다.');
                  setLink(diagramLink(cloudUid, diagram.id, location.href));
                })
              }
            >
              공유 링크 만들기
            </button>
          )}
        </div>
      </section>
      <section>
        <h3>파일 다운로드</h3>
        <p>이미지는 화면 밖의 영역을 포함한 전체 흐름을 담습니다.</p>
        <label className="share-image-option">
          <input
            type="checkbox"
            checked={includeSummary}
            onChange={({ target }) => {
              setIncludeSummary(target.checked);
              try {
                localStorage.setItem(summaryPreference, String(target.checked));
              } catch {
                // The current dialog still works when browser storage is unavailable.
              }
            }}
          />
          월간 요약 정보 포함
        </label>
        <div className="library-actions">
          {(['svg', 'png'] as const).map((format) => (
            <button
              key={format}
              disabled={busy}
              onClick={() =>
                void run(() =>
                  exportImage(
                    diagram,
                    measuredSizes(diagram.nodes, getInternalNode),
                    format,
                    includeSummary,
                  ),
                )
              }
            >
              {format.toUpperCase()} 저장
            </button>
          ))}
          <button onClick={exportFile}>JSON 파일 다운로드</button>
        </div>
      </section>
      {error && <p role="alert">{error}</p>}
      <div className="share-copy-status" role="status">
        {copied ? '링크를 복사했습니다.' : ''}
      </div>
    </dialog>
  );
}
