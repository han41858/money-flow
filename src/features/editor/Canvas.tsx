import { layoutTransfers } from '../edges/route';
import { visibleArea } from './visibleArea';
import { centeredViewport } from './viewport';
import { useCanvasNodeInteractions } from './useCanvasNodeInteractions';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import {
  ReactFlow,
  Background,
  Panel,
  useReactFlow,
  useNodesInitialized,
  useStore,
  BackgroundVariant,
  type EdgeChange,
  type NodeSelectionChange,
} from '@xyflow/react';
import { Grid2X2, Maximize, Minus, Plus, WandSparkles } from 'lucide-react';
import { canvasLabels } from './accessibility';
import { MoneyNodeCard } from '../nodes/MoneyNodeCard';
import { browserTextWidth } from '../nodes/sizing';
import { TransferEdge } from '../edges/TransferEdge';
import {
  buildGraph,
  transferInputs,
  type FlowNode,
  type FlowEdge,
} from './graph';
import { editor, type Selection } from './store';
import { canConnect } from '../edges/connections';
import type { Diagram } from '../../types/diagram';
import '@xyflow/react/dist/style.css';
import { recordViewport, useLibrary } from '../diagrams/library';

import { useStableItems } from './stable';
import { GroupRegion, type RegionNode } from '../groups/GroupRegion';
import { measuredSizes, type NodeSizes } from '../groups/geometry';
type CanvasNode = FlowNode | RegionNode;
const nodeTypes = { money: MoneyNodeCard, region: GroupRegion };
const edgeTypes = { transfer: TransferEdge };
const maxZoom = 2;
const minInputZoom = 0.15;

function parseZoomInput(value: string): number | undefined {
  const text = value.trim();
  if (!/^\d+(?:\.\d+)?%?$/.test(text)) return;
  const zoom = Number(text.replace(/%$/, '')) / 100;
  if (zoom >= minInputZoom && zoom <= maxZoom) return zoom;
}

function selectZoomInput(input: HTMLInputElement | null) {
  input?.focus();
  input?.select();
}

type Props = {
  diagram: Diagram;
  selected: Selection;
  setSelected: Dispatch<SetStateAction<Selection>>;
  openInspector: () => void;
  openTools?: () => void;
  toolsOpen?: boolean;
  readOnly?: boolean;
  fitOnOpen?: boolean;
};

export function Canvas({
  diagram,
  selected,
  setSelected,
  openInspector,
  openTools,
  toolsOpen = false,
  readOnly = false,
  fitOnOpen,
}: Props) {
  const areaRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const zoomButtonRef = useRef<HTMLButtonElement>(null);
  const restoreZoomFocus = useRef(false);
  const [editingZoom, setEditingZoom] = useState(false);
  useEffect(() => {
    if (!editingZoom && restoreZoomFocus.current) {
      restoreZoomFocus.current = false;
      zoomButtonRef.current?.focus();
    }
  }, [editingZoom]);
  const interacted = useRef(false);
  const trackView = () => {
    interacted.current = true;
  };
  const fit = useLibrary((s) => s.fit);
  const [grid, setGrid] = useState(true);
  const [source, setSource] = useState<string | null>(null);
  const [focusedNode, setFocusedNode] = useState<string | null>(null);
  const [panning, setPanning] = useState(false);
  const {
    positions,
    measurements,
    resizing,
    dragged,
    changeNodes,
    cancelDragFeedback,
    enableDragFeedback,
  } = useCanvasNodeInteractions(diagram, readOnly, selectionChanges);
  useEffect(() => {
    if (readOnly) return;
    const clearFeedback = () => {
      cancelDragFeedback();
      setPanning(false);
    };
    window.addEventListener('blur', clearFeedback);
    window.addEventListener('pointercancel', clearFeedback, true);
    return () => {
      window.removeEventListener('blur', clearFeedback);
      window.removeEventListener('pointercancel', clearFeedback, true);
    };
  }, [cancelDragFeedback, readOnly]);
  const labels = useMemo(() => canvasLabels(readOnly), [readOnly]);
  const graph = useMemo(
    () => buildGraph(diagram, browserTextWidth, measurements),
    [diagram, measurements],
  );
  const regions = useMemo(
    () => new Map(graph.groupNodes.map((n) => [n.id, n.data.group])),
    [graph],
  );
  const [shouldFit] = useState(
    () =>
      (fitOnOpen ?? fit) &&
      Boolean(diagram.nodes.length || diagram.groups.length),
  );
  const initialFitApplied = useRef(false);
  const nodesInitialized = useNodesInitialized();
  const canvasWidth = useStore((s) => s.width);
  const canvasHeight = useStore((s) => s.height);
  const {
    zoomIn,
    zoomOut,
    zoomTo,
    getInternalNode,
    getViewport,
    setViewport,
    viewportInitialized,
  } = useReactFlow();

  useLayoutEffect(() => {
    if (
      !shouldFit ||
      initialFitApplied.current ||
      interacted.current ||
      !nodesInitialized ||
      !viewportInitialized ||
      canvasWidth <= 0 ||
      canvasHeight <= 0
    )
      return;
    initialFitApplied.current = centerDiagram(
      diagram,
      measuredSizes(diagram.nodes, getInternalNode),
      maxZoom,
    );
  });
  // React Flow reports a dragged group, not the children carried with it.
  const movingGroups = new Set<string>();
  for (const { id, parentId } of graph.groupNodes) {
    if (dragged.has(id) || (parentId && movingGroups.has(parentId))) {
      movingGroups.add(id);
    }
  }
  const flowNodes = useStableItems<CanvasNode>([
    ...graph.groupNodes.map((n) => ({
      ...n,
      position: positions.get(n.id) ?? n.position,
      measured: measurements.get(n.id),
      data: { ...n.data, readOnly },
      selected: selected.groups.includes(n.data.group.id),
      className: movingGroups.has(n.id) ? 'is-moving' : undefined,
      ...(resizing?.id === n.id ? resizing.size : {}),
    })),
    ...graph.nodes.map((n) => {
      const connectionTarget =
        source && source !== n.id
          ? canConnect(diagram, source, n.id)
          : undefined;
      return {
        ...n,
        position: positions.get(n.id) ?? n.position,
        measured: measurements.get(n.id),
        data: {
          ...n.data,
          readOnly,
          connectionTarget,
          portFocused: focusedNode === n.id,
        },
        selected: selected.nodes.includes(n.id),
        className: [
          connectionTarget === undefined
            ? ''
            : connectionTarget
              ? 'valid-target'
              : 'invalid-target',
          (dragged.has(n.id) || (n.parentId && movingGroups.has(n.parentId))) &&
            'is-moving',
        ]
          .filter(Boolean)
          .join(' '),
      };
    }),
  ]);
  const transferRoutes = useMemo(() => {
    const offsets = new Map<string, { x: number; y: number }>();
    for (const node of [...graph.groupNodes, ...graph.nodes]) {
      const parent = node.parentId ? offsets.get(node.parentId) : undefined;
      const position = positions.get(node.id) ?? node.position;
      offsets.set(node.id, {
        x: (parent?.x ?? 0) + position.x - node.position.x,
        y: (parent?.y ?? 0) + position.y - node.position.y,
      });
    }
    const cards = new Map(
      [...graph.cards].map(([id, card]) => {
        const delta = offsets.get(id)!;
        return [id, { ...card, x: card.x + delta.x, y: card.y + delta.y }];
      }),
    );
    return layoutTransfers(transferInputs(graph, cards, browserTextWidth));
  }, [graph, positions]);
  const flowEdges = useStableItems<FlowEdge>(
    graph.edges.map((e) => ({
      ...e,
      data: { ...e.data!, readOnly, route: transferRoutes.get(e.id) },
      selected: selected.edges.includes(e.id),
    })),
  );
  const zoom = useStore((s) => s.transform[2]);
  const zoomPercent = Math.round(zoom * 100);

  function finishZoomEdit(value?: string) {
    setEditingZoom(false);
    const nextZoom = value === undefined ? undefined : parseZoomInput(value);
    if (nextZoom === undefined) return;
    trackView();
    void zoomTo(nextZoom);
  }

  function fitVisibleArea() {
    trackView();
    const sizes = measuredSizes(diagram.nodes, getInternalNode);
    centerDiagram(diagram, sizes, maxZoom);
  }

  function arrange() {
    trackView();
    const sizes = measuredSizes(diagram.nodes, getInternalNode);
    editor.autoArrange(sizes);
    centerDiagram(editor.current(), sizes);
  }

  function centerDiagram(
    { nodes, groups }: Diagram,
    sizes: NodeSizes,
    fitMaxZoom?: number,
  ) {
    const area = areaRef.current;
    if (!area || (!nodes.length && !groups.length)) return false;
    const canvas = area.getBoundingClientRect();
    const visible = visibleArea(area);
    const screenTop = Math.max(0, visible.top);
    const controlsTop = controlsRef.current?.getBoundingClientRect().top;
    const screenBottom = Math.min(
      window.innerHeight,
      visible.bottom,
      controlsTop ?? Infinity,
    );
    const viewport = centeredViewport(
      { nodes, groups },
      sizes,
      canvas,
      { ...visible, top: screenTop, bottom: screenBottom },
      getViewport().zoom,
      fitMaxZoom,
    );
    if (!viewport) return false;
    void setViewport(viewport);
    return true;
  }

  function selectionChanges(
    changes: NodeSelectionChange[],
    key: keyof Selection,
  ) {
    if (!changes.length) return;
    setSelected((previous) => {
      const ids = new Set(previous[key]);
      for (const change of changes) {
        if (change.selected) ids.add(change.id);
        else ids.delete(change.id);
      }
      return { ...previous, [key]: [...ids] };
    });
  }

  function changeEdges(changes: EdgeChange<FlowEdge>[]) {
    selectionChanges(
      changes.filter((c) => c.type === 'select'),
      'edges',
    );
  }

  return (
    <section className="canvas-shell" aria-label="자금 흐름 캔버스">
      <div
        ref={areaRef}
        className="flow-area"
        data-port-mode={readOnly ? undefined : source ? 'connecting' : 'idle'}
        data-panning={(!readOnly && panning) || undefined}
        data-node-dragging={(!readOnly && dragged.size > 0) || undefined}
        data-group-dragging={(!readOnly && movingGroups.size > 0) || undefined}
        data-group-resizing={(!readOnly && resizing !== null) || undefined}
        onPointerDownCapture={() => {
          trackView();
          enableDragFeedback();
        }}
        onWheelCapture={trackView}
        onFocusCapture={(event) => {
          const target = event.target;
          if (target.matches('.react-flow__node-money:focus-visible'))
            setFocusedNode(target.getAttribute('data-id'));
        }}
        onBlurCapture={(event) => {
          if (event.target.matches('.react-flow__node-money'))
            setFocusedNode(null);
        }}
        onKeyDownCapture={(e) => {
          trackView();
          if (
            (e.key === 'Enter' || e.key === ' ') &&
            e.target instanceof Element &&
            e.target.matches('.react-flow__node, .react-flow__edge')
          )
            openInspector();
        }}
      >
        <div className="absolute inset-0">
          <ReactFlow<CanvasNode, FlowEdge>
            ariaLabelConfig={labels}
            zIndexMode="manual"
            nodesDraggable={!readOnly}
            nodesConnectable={!readOnly}
            edgesReconnectable={!readOnly}
            nodes={flowNodes}
            edges={flowEdges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={(changes) => changeNodes(changes, regions)}
            onEdgesChange={changeEdges}
            onNodeClick={(event, node) => {
              if (
                !readOnly &&
                node.type === 'region' &&
                event.target instanceof Element &&
                event.target.closest('.group-name-trigger')
              ) {
                setSelected({
                  groups: [node.data.group.id],
                  nodes: [],
                  edges: [],
                });
                if (window.matchMedia('(max-width:720px)').matches) return;
              }
              openInspector();
            }}
            onEdgeClick={openInspector}
            onConnectStart={(_, p) => setSource(p.nodeId)}
            onConnectEnd={() => setSource(null)}
            onClickConnectStart={(_, p) => setSource(p.nodeId)}
            onClickConnectEnd={() => setSource(null)}
            isValidConnection={(c) => canConnect(diagram, c.source, c.target)}
            onConnect={(c) => {
              if (readOnly) return;
              const id = editor.connect(c.source, c.target);
              if (id) {
                setSelected({ groups: [], nodes: [], edges: [id] });
                openInspector();
              }
            }}
            onPaneClick={() =>
              setSelected({ groups: [], nodes: [], edges: [] })
            }
            deleteKeyCode={null}
            multiSelectionKeyCode={
              readOnly ? null : ['Meta', 'Control', 'Shift']
            }
            defaultViewport={diagram.viewport}
            onMoveStart={(event) => {
              if (!readOnly && event?.type === 'mousedown') setPanning(true);
            }}
            onMoveEnd={() => setPanning(false)}
            onViewportChange={(vp) =>
              !readOnly && recordViewport(diagram.id, vp, interacted.current)
            }
            minZoom={Math.min(minInputZoom, zoom, diagram.viewport.zoom)}
            maxZoom={maxZoom}
            aria-label="월간 자금 흐름도"
          >
            {grid && (
              <Background
                color="#cbced5"
                gap={19}
                size={1.4}
                variant={BackgroundVariant.Dots}
              />
            )}
            {!graph.nodes.length && !graph.groupNodes.length && (
              <div className="empty-canvas">
                {readOnly ? (
                  '비어 있는 흐름입니다.'
                ) : (
                  <>
                    <span>수입 노드를 추가해 자금 흐름을 시작하세요.</span>
                    {openTools && (
                      <button
                        type="button"
                        className="empty-canvas-tools nopan nowheel"
                        aria-haspopup="dialog"
                        aria-expanded={toolsOpen}
                        onClick={openTools}
                      >
                        편집 도구에서 노드 추가
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
            {source && (
              <Panel
                position="bottom-center"
                className="connection-hint"
                role="status"
              >
                연결할 노드의 왼쪽 점을 선택하세요
              </Panel>
            )}
            <Panel
              position={readOnly ? 'bottom-left' : 'bottom-right'}
              className="canvas-controls"
              ref={controlsRef}
            >
              <button aria-label="축소" onClick={() => void zoomOut()}>
                <Minus size={16} />
              </button>
              <div className="canvas-zoom">
                {editingZoom ? (
                  <input
                    ref={selectZoomInput}
                    type="text"
                    aria-label="확대 비율"
                    inputMode="numeric"
                    defaultValue={zoomPercent}
                    onBlur={(event) => {
                      if (!restoreZoomFocus.current)
                        finishZoomEdit(event.currentTarget.value);
                    }}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing) return;
                      if (event.key !== 'Enter' && event.key !== 'Escape')
                        return;
                      event.preventDefault();
                      event.stopPropagation();
                      restoreZoomFocus.current = true;
                      finishZoomEdit(
                        event.key === 'Enter'
                          ? event.currentTarget.value
                          : undefined,
                      );
                    }}
                  />
                ) : (
                  <button
                    ref={zoomButtonRef}
                    type="button"
                    aria-label="확대 비율"
                    data-tooltip="배율 입력"
                    onClick={() => setEditingZoom(true)}
                  >
                    {zoomPercent}%
                  </button>
                )}
              </div>
              <button aria-label="확대" onClick={() => void zoomIn()}>
                <Plus size={16} />
              </button>
              <i />
              <button aria-label="전체 보기" onClick={fitVisibleArea}>
                <Maximize size={15} />
              </button>
              {!readOnly && (
                <button
                  aria-label="자동 정렬"
                  disabled={!graph.nodes.length}
                  onClick={arrange}
                >
                  <WandSparkles size={15} />
                </button>
              )}
              <button
                aria-label="격자 표시"
                aria-pressed={grid}
                onClick={() => setGrid(!grid)}
              >
                <Grid2X2 size={15} />
              </button>
            </Panel>
          </ReactFlow>
        </div>
      </div>
    </section>
  );
}
