import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ReactFlowProvider, useReactFlow } from '@xyflow/react';
import { PanelLeft, Plus } from 'lucide-react';
import { useHomeStartup } from './HomeStartup';
import { Logo } from './Logo';
import { Metrics } from './Metrics';
import { ResponsivePanel } from './ResponsivePanel';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';
import { useShortcuts } from './useShortcuts';
import { ShareDialog } from '../features/sharing/ShareDialog';
import { centeredViewport, revealOffset } from '../features/editor/viewport';
import { planNodePaste } from '../features/editor/pastePlacement';
import { visibleArea } from '../features/editor/visibleArea';
import { Canvas } from '../features/editor/Canvas';
import { Inspector } from '../features/editor/Inspector';
import {
  editor,
  emptySelection,
  type Kind,
  type NodeClipboard,
  type Selection,
} from '../features/editor/store';
import { browserTextWidth, cardSize } from '../features/nodes/sizing';
import { insertionPoint } from '../features/editor/placement';
import { newNodeName } from '../features/nodes/presentation';

import {
  CloudEntry,
  LibraryDialog,
  StorageNotice,
} from '../features/diagrams/LibraryDialog';
import {
  useLibrary,
  createBlank,
  start,
  open as openDiagram,
} from '../features/diagrams/library';

import { measuredSizes, newGroupBounds } from '../features/groups/geometry';

function Workspace({
  clipboard,
  setClipboard,
  accountAction,
}: {
  clipboard: NodeClipboard | null;
  setClipboard: (value: NodeClipboard) => void;
  accountAction?: ReactNode;
}) {
  const diagram = editor.useDiagram((s) => s.diagram);
  const { nodes, edges } = diagram;
  const [shareOpen, setShareOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const { busy, cloudRole } = useLibrary();
  const readOnly = cloudRole === 'viewer';
  const canShare = cloudRole !== 'viewer' && cloudRole !== 'editor';
  const [selection, setSelected] = useState<Selection>(emptySelection);
  const selected = {
    groups: selection.groups.filter((id) =>
      diagram.groups.some((g) => g.id === id),
    ),
    nodes: selection.nodes.filter((id) => nodes.some((n) => n.id === id)),
    edges: selection.edges.filter((id) => edges.some((e) => e.id === id)),
  };
  const count =
    selected.nodes.length + selected.edges.length + selected.groups.length;
  const [mobile, setMobile] = useState<'tools' | 'details' | null>(null);
  const {
    getInternalNode,
    screenToFlowPosition,
    flowToScreenPosition,
    getViewport,
    setViewport,
  } = useReactFlow();
  const remove = useCallback(() => {
    editor.remove(selection);
    setSelected(emptySelection);
    setMobile(null);
  }, [selection]);
  const close = () => {
    setSelected(emptySelection);
    setMobile(null);
  };
  const copyNodes = useCallback(() => {
    const copied = editor.copyNodes(selection.nodes, selection.groups);
    if (!copied) return false;
    setClipboard(copied);
    return true;
  }, [selection.nodes, selection.groups, setClipboard]);
  const pasteNodes = useCallback(() => {
    const area = document.querySelector('#editor-main .flow-area');
    if (!clipboard || !area) return false;
    const canvas = area.getBoundingClientRect();
    if (clipboard.groups?.length) {
      const center = screenToFlowPosition({
        x: canvas.left + canvas.width / 2,
        y: canvas.top + canvas.height / 2,
      });
      setSelected(editor.pasteSelection(clipboard, center, browserTextWidth));
    } else {
      const available = visibleArea(area);
      const controlsTop = area
        .querySelector('.canvas-controls')
        ?.getBoundingClientRect().top;
      const visible = {
        left: Math.max(0, available.left),
        top: Math.max(0, available.top),
        right: Math.min(window.innerWidth, available.right),
        bottom: Math.min(
          window.innerHeight,
          available.bottom,
          controlsTop ?? Infinity,
        ),
      };
      if (visible.right <= visible.left || visible.bottom <= visible.top)
        return false;
      const view = getViewport();
      const toFlowX = (x: number) => (x - canvas.left - view.x) / view.zoom;
      const toFlowY = (y: number) => (y - canvas.top - view.y) / view.zoom;
      // Read the store here rather than the rendered diagram so a quick second
      // paste already treats the first copy as occupied.
      const current = editor.current();
      const plan = planNodePaste(
        current,
        clipboard,
        {
          left: toFlowX(visible.left),
          top: toFlowY(visible.top),
          right: toFlowX(visible.right),
          bottom: toFlowY(visible.bottom),
        },
        measuredSizes(current.nodes, getInternalNode),
        browserTextWidth,
      );
      if (!plan) return false;
      setSelected(
        editor.pasteSelection(clipboard, plan.center, browserTextWidth),
      );
      if (plan.reveal) {
        const viewport = centeredViewport(
          { nodes: plan.nodes, groups: [] },
          plan.sizes,
          canvas,
          visible,
          view.zoom,
        );
        if (viewport) void setViewport(viewport);
      }
    }
    setMobile(null);
    return true;
  }, [
    clipboard,
    getInternalNode,
    getViewport,
    screenToFlowPosition,
    setViewport,
  ]);

  const clear = useCallback(() => {
    setSelected(emptySelection);
    setMobile(null);
  }, []);
  useShortcuts({
    blocked: readOnly || libraryOpen || shareOpen,
    copyNodes,
    pasteNodes,
    remove,
    clear,
  });
  const select = (s: Selection) => {
    setSelected(s);
    setMobile('details');
  };

  function revealAdded(
    canvas: Element,
    position: { x: number; y: number },
    size: { width: number; height: number },
    group = false,
  ) {
    requestAnimationFrame(() => {
      const area = visibleArea(canvas, group);
      const top = flowToScreenPosition(position);
      const viewport = getViewport();
      const padding = group ? 0 : 10;
      const dx = revealOffset(
        top.x,
        size.width * viewport.zoom,
        group ? area.left : -Infinity,
        area.right,
        padding,
        group,
      );
      const dy = revealOffset(
        top.y,
        size.height * viewport.zoom,
        area.top,
        area.bottom,
        padding,
        group,
      );
      if (dx || dy)
        void setViewport({
          ...viewport,
          x: viewport.x + dx,
          y: viewport.y + dy,
        });
    });
  }

  function addGroup() {
    const canvas = document.querySelector('.flow-area')!;
    const area = visibleArea(canvas, true);
    const center = screenToFlowPosition({
      x: (area.left + area.right) / 2,
      y: (area.top + area.bottom) / 2,
    });
    const sizes = measuredSizes(nodes, getInternalNode);
    const id = editor.addGroup(newGroupBounds([], sizes, center), sizes);
    const group = editor.current().groups.find((item) => item.id === id)!;
    select({ nodes: [], edges: [], groups: [id] });
    revealAdded(canvas, group.position, group, true);
  }

  function add(kind: Kind) {
    const canvas = document.querySelector('.flow-area')!;
    const box = visibleArea(canvas, true);
    const size = cardSize(newNodeName(kind), browserTextWidth);
    const point = insertionPoint(
      kind,
      nodes,
      screenToFlowPosition({ x: box.left, y: box.top }),
      screenToFlowPosition({ x: box.right, y: box.bottom }),
      diagram.groups,
      size,
      measuredSizes(nodes, getInternalNode),
    );
    const id = editor.addNode(kind, point);
    select({ groups: [], nodes: [id], edges: [] });
    revealAdded(canvas, point, size);
  }

  return (
    <div className="workspace" inert={busy}>
      <a className="skip-link" href="#editor-main">
        캔버스로 건너뛰기
      </a>
      <Topbar
        diagram={diagram}
        setShareOpen={setShareOpen}
        setLibraryOpen={setLibraryOpen}
      />
      {shareOpen && canShare && (
        <ShareDialog close={() => setShareOpen(false)} />
      )}
      {libraryOpen ? (
        <LibraryDialog
          close={() => setLibraryOpen(false)}
          accountAction={accountAction}
        />
      ) : (
        <StorageNotice showStatus={false} />
      )}
      <div className="workspace-body">
        {!readOnly && (
          <ResponsivePanel
            open={mobile === 'tools'}
            side="left"
            label="편집 도구"
            close={() => setMobile(null)}
          >
            <Sidebar
              diagram={diagram}
              mobile={mobile}
              setMobile={setMobile}
              clipboard={clipboard}
              add={add}
              addGroup={addGroup}
              pasteNodes={pasteNodes}
              select={select}
            />
          </ResponsivePanel>
        )}
        <main id="editor-main" tabIndex={-1} aria-label={diagram.name}>
          {!readOnly && (
            <button
              className="mobile-only node-list-toggle"
              aria-label="편집 도구 열기"
              aria-haspopup="dialog"
              aria-expanded={mobile === 'tools'}
              onClick={() => setMobile('tools')}
            >
              <PanelLeft size={16} />
              편집
            </button>
          )}
          <Metrics diagram={diagram} />
          <div className="editor-area">
            <Canvas
              key={diagram.id}
              diagram={diagram}
              selected={selected}
              setSelected={setSelected}
              openInspector={() => setMobile('details')}
              readOnly={readOnly}
            />
            {!readOnly && count > 0 && (
              <ResponsivePanel
                open={mobile === 'details'}
                side="right"
                label="선택한 객체 속성"
                close={close}
              >
                <div
                  className={
                    'detail-wrap' + (mobile === 'details' ? ' open' : '')
                  }
                >
                  <Inspector
                    key={JSON.stringify(selected)}
                    diagram={diagram}
                    selected={selected}
                    select={select}
                    remove={remove}
                    copy={copyNodes}
                    close={close}
                  />
                </div>
              </ResponsivePanel>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

const savedAt = new Intl.DateTimeFormat('ko-KR', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

function CloudFlowPreview({ thumbnail }: { thumbnail?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="startup-card-preview" aria-hidden="true">
      {thumbnail && !failed ? (
        <img src={thumbnail} alt="" onError={() => setFailed(true)} />
      ) : (
        <svg
          data-testid="flow-thumbnail-placeholder"
          width="36"
          height="36"
          viewBox="0 0 36 36"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          focusable="false"
        >
          <rect x="3" y="13" width="10" height="10" rx="2" />
          <rect x="23" y="3" width="10" height="10" rx="2" />
          <rect x="23" y="23" width="10" height="10" rx="2" />
          <path d="M13 18h5M18 8v20M18 8h5M18 28h5" />
        </svg>
      )}
    </span>
  );
}

export function App({ accountAction }: { accountAction?: ReactNode }) {
  const [clipboard, setClipboard] = useState<NodeClipboard | null>(null);
  useEffect(() => {
    void start({ retryCloudError: false });
  }, []);
  const session = useLibrary((s) => s.session);
  const error = useLibrary((s) => s.error);
  const busy = useLibrary((s) => s.busy);
  const entries = useLibrary((s) => s.entries);
  const cloud = useLibrary((s) => s.cloudUid !== null);
  const ready = useLibrary((s) => s.ready);
  // Local start may still be creating the first flow after its first list read.
  const prepared = Boolean(session || error || (ready && (cloud || !busy)));
  const startingHome = useHomeStartup(prepared);
  if (startingHome && !prepared) return null;

  const newFlow = (
    <button
      className="startup-new-flow"
      disabled={busy || (cloud && Boolean(error))}
      onClick={() => void createBlank()}
    >
      {cloud && <Plus size={16} aria-hidden="true" />}
      {cloud ? '새로 만들기' : '새 흐름 시작'}
    </button>
  );
  if (!session)
    return (
      <main className={cloud ? 'library-start cloud-home' : 'library-start'}>
        <header className="startup-header">
          <h1 className="start-brand">
            <span className="logo-tile">
              <Logo size={30} />
            </span>
            Money Flow
          </h1>
          {cloud && accountAction}
        </header>
        {cloud ? (
          <>
            <StorageNotice errorMessage="클라우드 작업을 완료할 수 없습니다. 연결을 확인한 뒤 다시 시도하세요." />
            <div className="startup-list-heading">
              <h2>내 자금 흐름</h2>
              {ready && newFlow}
            </div>
          </>
        ) : (
          <>
            <CloudEntry />
            {error && <p role="alert">{error}</p>}
          </>
        )}
        {entries.length ? (
          <>
            {!cloud && <h2>저장된 자금 흐름 이어서 편집</h2>}
            <ul className={cloud ? 'startup-flow-grid' : 'startup-flow-list'}>
              {entries.map((entry) => {
                const timestamp = Date.parse(entry.updatedAt);
                return (
                  <li key={entry.id}>
                    <button
                      disabled={busy}
                      onClick={() => void openDiagram(entry.id)}
                    >
                      {cloud && (
                        <CloudFlowPreview
                          key={entry.thumbnail}
                          thumbnail={entry.thumbnail}
                        />
                      )}
                      <span
                        className={cloud ? 'startup-card-title' : undefined}
                      >
                        {entry.name}
                      </span>
                      {entry.role === 'editor' && <span>편집 가능</span>}
                      {entry.role === 'viewer' && <span>읽기 전용</span>}
                      {Number.isFinite(timestamp) && (
                        <time dateTime={entry.updatedAt}>
                          {savedAt.format(timestamp)}
                        </time>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
            {!cloud && newFlow}
          </>
        ) : cloud && ready && !error ? (
          <p className="startup-empty">저장된 자금 흐름이 없습니다.</p>
        ) : error ? (
          !cloud && (
            <button disabled={busy} onClick={() => void start()}>
              다시 열기
            </button>
          )
        ) : (
          <p role="status">저장된 자금 흐름을 여는 중…</p>
        )}
      </main>
    );
  return (
    <ReactFlowProvider key={session}>
      <Workspace
        clipboard={clipboard}
        setClipboard={setClipboard}
        accountAction={accountAction}
      />
    </ReactFlowProvider>
  );
}
