import type { Diagram } from '../../types/diagram';
import { amountLabelBox, type Box } from '../edges/geometry';
import { layoutTransfers } from '../edges/route';
import {
  enclosingBounds,
  rectsOverlap,
  type NodeSizes,
} from '../groups/geometry';
import { cardSize, totalLineHeight, type MeasureText } from '../nodes/sizing';
import type { NodeClipboard } from './clipboard';
import { buildGraph, transferInputs } from './graph';

type Point = Pick<Box, 'x' | 'y'>;
type Limits = { left: number; top: number; right: number; bottom: number };
type Obstacle = { box: Box; gap: number };
export const transferClearance = 2;
const unbounded = {
  left: -Infinity,
  top: -Infinity,
  right: Infinity,
  bottom: Infinity,
};

function translate(box: Box, { x, y }: Point): Box {
  return { ...box, x: box.x + x, y: box.y + y };
}

function boundsOf(boxes: Box[]) {
  return enclosingBounds(
    boxes.map(({ x, y, ...size }) => ({
      ...size,
      position: { x, y },
    })),
  );
}

function groupBox({ position, width, height }: Diagram['groups'][number]): Box {
  return { ...position, width, height };
}

function targetGeometry(
  diagram: Diagram,
  sizes: NodeSizes,
  measure: MeasureText,
) {
  const graph = buildGraph(diagram, measure, sizes);
  const groups = new Map(
    diagram.groups.map((group) => [group.id, groupBox(group)]),
  );
  const nodes = new Map<string, Box>();
  for (const { id, data } of graph.nodes) {
    const card = cardSize(data.node.name, measure);
    const measured = sizes.get(id);
    nodes.set(id, {
      ...data.node.position,
      width: Math.max(card.width, measured?.width ?? 0),
      height: Math.max(
        card.height + (data.totals.length ? totalLineHeight : 0),
        measured?.height ?? 0,
      ),
    });
  }
  const obstacles: Obstacle[] = [...groups.values(), ...nodes.values()].map(
    (box) => ({ box, gap: transferClearance }),
  );
  const routes = layoutTransfers(transferInputs(graph));
  for (const { geometry, label, labelPosition, stroke } of routes.values()) {
    obstacles.push(
      { box: amountLabelBox(label, labelPosition), gap: transferClearance },
      { box: geometry.arrowBounds, gap: transferClearance },
    );
    // Use the routed centerline, not a bounding box around the whole edge.
    const { centerline } = geometry;
    for (let i = 1; i < centerline.length; i++) {
      const from = centerline[i - 1];
      const to = centerline[i];
      obstacles.push({
        box: {
          x: Math.min(from.x, to.x) - stroke / 2,
          y: Math.min(from.y, to.y) - stroke / 2,
          width: Math.abs(to.x - from.x) + stroke,
          height: Math.abs(to.y - from.y) + stroke,
        },
        gap: transferClearance,
      });
    }
  }
  return { obstacles, nodes, groups };
}

function liveSourceBounds(
  diagram: Diagram,
  clipboard: NodeClipboard,
  target: ReturnType<typeof targetGeometry>,
) {
  if (!clipboard.sourceDiagramId || clipboard.sourceDiagramId !== diagram.id)
    return;
  const boxes: Box[] = [];
  for (const { id } of clipboard.nodes) {
    const box = target.nodes.get(id);
    if (!box) return;
    boxes.push(box);
  }
  for (const { id } of clipboard.groups ?? []) {
    const box = target.groups.get(id);
    if (!box) return;
    boxes.push(box);
  }
  return boundsOf(boxes);
}

function nearestFree(
  cards: Box[],
  obstacles: Obstacle[],
  ideal: Point,
  limits: Limits,
) {
  const { left, top, right, bottom } = limits;
  if (left > right || top > bottom) return;
  const clamp = (value: number, min: number, max: number) =>
    Math.max(min, Math.min(value, max));
  const x0 = clamp(ideal.x, left, right);
  const y0 = clamp(ideal.y, top, bottom);
  const free = (offset: Point) =>
    cards.every((card) => {
      const box = translate(card, offset);
      return obstacles.every(
        (item) => !rectsOverlap(box, item.box, item.gap, item.gap),
      );
    });
  if (free({ x: x0, y: y0 })) return { x: x0, y: y0 };

  // Each card/obstacle pair excludes an open rectangle of translations.
  // Between consecutive x boundaries the blocked y intervals are constant.
  // Checking those boundaries and the preferred x finds the nearest free point
  // without relying on a grid step that could skip a narrow opening.
  const blocked: Limits[] = [];
  const candidates = new Set([x0]);
  for (const card of cards) {
    for (const { box, gap } of obstacles) {
      const pad = gap + 0.001; // Keep the final overlap check clear of rounding error.
      const rect = {
        left: box.x - card.x - card.width - pad,
        right: box.x + box.width - card.x + pad,
        top: box.y - card.y - card.height - pad,
        bottom: box.y + box.height - card.y + pad,
      };
      if (
        rect.right <= left ||
        rect.left >= right ||
        rect.bottom <= top ||
        rect.top >= bottom
      )
        continue;
      blocked.push(rect);
      candidates.add(clamp(rect.left, left, right));
      candidates.add(clamp(rect.right, left, right));
    }
  }
  blocked.sort((a, b) => a.top - b.top);
  const xs = [...candidates].sort(
    (a, b) => Math.abs(a - ideal.x) - Math.abs(b - ideal.x),
  );
  let best: Point | undefined;
  let distance = Infinity;
  for (const x of xs) {
    const dx = (x - ideal.x) ** 2;
    if (dx >= distance) break;
    const active = blocked.filter((rect) => rect.left < x && x < rect.right);
    let down = y0;
    for (const rect of active) {
      if (rect.top >= down) break;
      if (rect.bottom > down) down = rect.bottom;
    }
    let up = y0;
    for (let i = active.length - 1; i >= 0; i--) {
      const rect = active[i];
      if (rect.top < up && up < rect.bottom) up = rect.top;
    }
    for (const y of [up, down]) {
      const score = dx + (y - ideal.y) ** 2;
      if (y >= top && y <= bottom && score < distance && free({ x, y })) {
        best = { x, y };
        distance = score;
      }
    }
  }
  return best;
}

export function planNodePaste(
  diagram: Diagram,
  clipboard: NodeClipboard,
  visible: Limits,
  sizes: NodeSizes,
  measure: MeasureText,
) {
  const groups = clipboard.groups ?? [];
  if (!clipboard.nodes.length && !groups.length) return;
  const copies = buildGraph({ ...diagram, ...clipboard, groups: [] }, measure);
  const bodies = clipboard.nodes.map((node) => ({
    ...node.position,
    ...cardSize(node.name, measure),
  }));
  const cards = copies.nodes.map(({ data }, index) => ({
    ...bodies[index],
    height: bodies[index].height + (data.totals.length ? totalLineHeight : 0),
  }));
  const groupBoxes = groups.map(groupBox);
  const footprint = [...cards, ...groupBoxes];
  const bounds = boundsOf(footprint);
  const target = targetGeometry(diagram, sizes, measure);
  const source = liveSourceBounds(diagram, clipboard, target);
  const ideal = source
    ? {
        x: source.position.x - bounds.position.x,
        y:
          source.position.y +
          source.height +
          transferClearance +
          0.001 -
          bounds.position.y,
      }
    : {
        x:
          (visible.left + visible.right - bounds.width) / 2 - bounds.position.x,
        y:
          (visible.top + visible.bottom - bounds.height) / 2 -
          bounds.position.y,
      };
  const limits = {
    left: visible.left - bounds.position.x,
    top: visible.top - bounds.position.y,
    right: visible.right - bounds.position.x - bounds.width,
    bottom: visible.bottom - bounds.position.y - bounds.height,
  };
  // An identifiable source is a stronger anchor than the current viewport.
  const offset =
    (!source && nearestFree(footprint, target.obstacles, ideal, limits)) ||
    nearestFree(footprint, target.obstacles, ideal, unbounded);
  if (!offset) return;
  const bodyBounds = boundsOf([...bodies, ...groupBoxes]);
  return {
    offset,
    center: {
      x: bodyBounds.position.x + bodyBounds.width / 2 + offset.x,
      y: bodyBounds.position.y + bodyBounds.height / 2 + offset.y,
    },
    reveal:
      offset.x < limits.left ||
      offset.x > limits.right ||
      offset.y < limits.top ||
      offset.y > limits.bottom,
    groups: groups.map((group) => ({
      ...group,
      position: {
        x: group.position.x + offset.x,
        y: group.position.y + offset.y,
      },
    })),
    nodes: clipboard.nodes.map((node) => ({
      ...node,
      position: {
        x: node.position.x + offset.x,
        y: node.position.y + offset.y,
      },
    })),
    sizes: new Map(
      clipboard.nodes.map(({ id }, index) => {
        const { width, height } = cards[index];
        return [id, { width, height }];
      }),
    ),
  };
}
