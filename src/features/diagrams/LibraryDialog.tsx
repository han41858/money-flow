import { useRef, useState, type ReactNode } from 'react';
import {
  Check,
  Copy,
  Download,
  FilePlus2,
  FolderOpen,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { editor } from '../editor/store';
import * as library from './library';
import { InvitationPanel } from '../sharing/InvitationPanel';
import { useModalDialog } from '../../lib/editing';

export function CloudEntry() {
  const busy = library.useLibrary((s) => s.busy);
  return (
    <a
      className="cloud-link"
      href="#cloud"
      aria-disabled={busy}
      onClick={async (event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        const destination = event.currentTarget.href;
        if (!busy && (await library.saveBeforeLeaving()))
          location.assign(destination);
      }}
    >
      개인 클라우드
    </a>
  );
}

export function StorageNotice({
  showStatus = true,
  errorMessage,
}: {
  showStatus?: boolean;
  errorMessage?: string;
}) {
  const state = library.useLibrary();
  const { error, conflict, busy, dirty, offline, cloudUid } = state;
  const cloudMessage =
    cloudUid && (showStatus || offline) ? library.cloudSaveMessage(state) : '';
  if (!error && !conflict && !cloudMessage) return null;
  return (
    <section
      className="storage-notice"
      role={error || conflict ? 'alert' : 'status'}
    >
      {cloudUid && cloudMessage && <p>{cloudMessage}</p>}
      {conflict && (
        <>
          <p>
            {cloudUid
              ? '다른 기기에서 이 흐름이 변경되었거나 삭제되었습니다. 최신 내용을 열거나 현재 내용을 새 흐름으로 보관하세요.'
              : conflict.revision === null
                ? '다른 탭에서 이 흐름을 삭제했습니다. 현재 내용을 새 흐름으로 보관할 수 있습니다.'
                : '다른 탭에서 이 흐름을 수정했습니다. 어떤 내용을 유지할지 선택하세요.'}
          </p>
          <button disabled={busy} onClick={() => void library.reloadLatest()}>
            최신 내용 불러오기
          </button>
          <button
            disabled={busy}
            onClick={() => void library.keepLocal(conflict)}
          >
            {cloudUid || conflict.revision === null
              ? '새 흐름으로 보관'
              : '현재 탭 내용으로 계속'}
          </button>
        </>
      )}
      {error && (
        <>
          <p>{errorMessage ?? error}</p>
          {(dirty || cloudUid) && !conflict && (
            <button disabled={busy} onClick={() => void library.retrySave()}>
              {dirty ? '저장 다시 시도' : '연결 다시 시도'}
            </button>
          )}
        </>
      )}
    </section>
  );
}

export function LibraryDialog({
  close,
  accountAction,
  accountFeedback,
}: {
  close: () => void;
  accountAction?: ReactNode;
  accountFeedback?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const diagram = editor.useDiagram((s) => s.diagram);
  const { entries, busy, cloudUid, flowKey, cloudRole } = library.useLibrary();
  const isOwner = cloudRole === null || cloudRole === 'owner';
  const [name, setName] = useState(diagram.name);
  useModalDialog(ref);
  return (
    <dialog
      ref={ref}
      className="library-dialog"
      aria-labelledby="library-title"
      onCancel={close}
    >
      <div className="library-top">
        <h2 id="library-title">
          <FolderOpen size={20} /> 내 자금 흐름
        </h2>
        {cloudUid && accountAction && (
          <div className="cloud-account-actions">{accountAction}</div>
        )}
        <button aria-label="목록 닫기" onClick={close}>
          <X size={18} />
        </button>
      </div>
      {cloudUid && accountFeedback}
      {!cloudUid && (
        <>
          <p className="backup-note">
            데이터는 이 브라우저에만 저장됩니다. JSON 파일을 다운로드해 백업할
            수 있습니다.
          </p>
          <CloudEntry />
        </>
      )}
      <section className="library-saved">
        {cloudUid && <h3>클라우드 저장 목록</h3>}
        <div
          className="library-list"
          aria-label={cloudUid ? '클라우드 저장 목록' : '저장된 자금 흐름'}
        >
          {entries.map((item) => (
            <button
              key={item.id}
              disabled={busy}
              aria-current={flowKey === item.id ? 'true' : undefined}
              onClick={() => {
                if (item.id === flowKey) close();
                else void library.open(item.id);
              }}
            >
              <span>{item.name}</span>
              {flowKey === item.id ? (
                <Check size={16} aria-label="현재 흐름" />
              ) : (
                <span>
                  {item.role === 'viewer'
                    ? '읽기 전용'
                    : item.role === 'editor'
                      ? '편집 가능'
                      : '열기'}
                </span>
              )}
            </button>
          ))}
        </div>
      </section>
      <StorageNotice showStatus={!cloudUid} />
      {cloudRole !== 'viewer' && (
        <section className="document-actions">
          <h3>현재 흐름 관리</h3>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void library.rename(name);
            }}
          >
            <label className="field">
              흐름 이름
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </label>
            <button
              disabled={busy || !name.trim() || name.trim() === diagram.name}
            >
              이름 변경
            </button>
          </form>
          {isOwner && (
            <div className="library-actions">
              <button disabled={busy} onClick={() => void library.duplicate()}>
                <Copy />
                복제
              </button>
              <button onClick={library.exportFile}>
                <Download />
                JSON 파일 다운로드
              </button>
              <button
                className="danger"
                disabled={busy}
                onClick={() => {
                  if (
                    window.confirm('“' + diagram.name + '” 흐름을 삭제할까요?')
                  )
                    void library.remove();
                }}
              >
                <Trash2 />
                삭제
              </button>
            </div>
          )}
        </section>
      )}
      {cloudUid && cloudRole === 'owner' && flowKey && (
        <InvitationPanel key={flowKey} id={flowKey} owner={cloudUid} />
      )}
      <div className="library-actions">
        <button disabled={busy} onClick={() => void library.createBlank()}>
          <FilePlus2 />
          새로 만들기
        </button>
        <button disabled={busy} onClick={() => file.current?.click()}>
          <Upload />
          JSON 가져오기
        </button>
        <input
          ref={file}
          type="file"
          accept=".json,application/json"
          aria-label="JSON 파일 선택"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void library.importFile(f);
          }}
        />
      </div>
    </dialog>
  );
}
