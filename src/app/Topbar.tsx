import { useId } from 'react';
import { useStore } from 'zustand';
import { FilePlus2, FolderOpen, Redo2, Share2, Undo2 } from 'lucide-react';
import type { Diagram } from '../types/diagram';
import { FlowName } from '../features/diagrams/FlowName';
import { createBlank, useLibrary } from '../features/diagrams/library';
import { editor } from '../features/editor/store';
import { Logo } from './Logo';

export function Topbar({
  diagram,
  setShareOpen,
  setLibraryOpen,
}: {
  diagram: Diagram;
  setShareOpen: (open: boolean) => void;
  setLibraryOpen: (open: boolean) => void;
}) {
  const undoable = useStore(editor.history, (s) => s.pastStates.length > 0);
  const redoable = useStore(editor.history, (s) => s.futureStates.length > 0);
  const role = useLibrary((s) => s.cloudRole);
  const readOnly = role === 'viewer';
  const undoShortcut = useId();
  const redoShortcut = useId();
  return (
    <header className="topbar">
      <div className="brand">
        <Logo size={34} />
        Money Flow
      </div>
      <span className="header-divider" />
      {readOnly ? (
        <p className="workspace-title">{diagram.name} · 읽기 전용</p>
      ) : (
        <FlowName key={diagram.id} name={diagram.name} />
      )}
      <div className="history-tools">
        {!readOnly && (
          <>
            <button
              className="history-button"
              aria-label="실행 취소"
              aria-describedby={undoShortcut}
              data-tooltip="실행 취소 (Ctrl/⌘ Z)"
              disabled={!undoable}
              onClick={() => editor.history.getState().undo()}
            >
              <Undo2 size={17} />
            </button>
            {/* The tooltip is visual only, so the shortcut is also described. */}
            <span id={undoShortcut} hidden>
              단축키 Ctrl/⌘ Z
            </span>
            <button
              className="history-button"
              aria-label="다시 실행"
              aria-describedby={redoShortcut}
              data-tooltip="다시 실행 (Ctrl/⌘ Shift Z)"
              disabled={!redoable}
              onClick={() => editor.history.getState().redo()}
            >
              <Redo2 size={17} />
            </button>
            <span id={redoShortcut} hidden>
              단축키 Ctrl/⌘ Shift Z
            </span>
          </>
        )}
        {role !== 'editor' && !readOnly && (
          <button
            className="fresh share-trigger"
            aria-label="공유"
            title="공유"
            onClick={() => setShareOpen(true)}
          >
            <Share2 size={15} />
            <span>공유</span>
          </button>
        )}
        <button
          className="fresh"
          aria-label="내 자금 흐름"
          title="내 자금 흐름"
          onClick={() => setLibraryOpen(true)}
        >
          <FolderOpen size={15} />
          <span>내 자금 흐름</span>
        </button>
        <button
          className="fresh"
          aria-label="새로 만들기"
          title="새로 만들기"
          onClick={() => void createBlank()}
        >
          <FilePlus2 size={15} />
          <span>새로 만들기</span>
        </button>
      </div>
    </header>
  );
}
