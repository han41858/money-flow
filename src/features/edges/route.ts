import type { MoneyEdge } from '../../types/diagram';
import { portSize } from '../nodes/sizing';
import {
  amountLabelBox,
  labelBlocker,
  transferGeometry,
  type Box,
} from './geometry';
import { amountLabel, edgeWidth } from './money';

type Point = { x: number; y: number };

export type TransferRouteInput = {
  edge: MoneyEdge;
  sourceCard: Box;
  targetCard: Box;
  sourcePort: number;
  targetPort: number;
  targetPortCount: number;
  obstacles: Box[];
};

type RoutedTransfer = {
  label: string;
  stroke: number;
  geometry: ReturnType<typeof transferGeometry>;
  labelLeader?: string;
};

export function transferRoute(
  {
    edge,
    sourceCard,
    targetCard,
    sourcePort,
    targetPort,
    targetPortCount,
    obstacles,
  }: TransferRouteInput,
  handles?: { source: Point; target: Point },
): RoutedTransfer {
  // React Flow reports the outer handles as nodes move. For static scenes,
  // derive the same connection points directly from the card rectangles.
  const source = handles
    ? { x: handles.source.x - portSize, y: handles.source.y }
    : {
        x: sourceCard.x + sourceCard.width,
        y: sourceCard.y + sourceCard.height / 2,
      };
  const target = handles
    ? { x: handles.target.x + portSize, y: handles.target.y }
    : { x: targetCard.x, y: targetCard.y + targetCard.height / 2 };
  const label = amountLabel(edge.min, edge.max);
  const stroke = edgeWidth(edge);
  return {
    label,
    stroke,
    geometry: transferGeometry(
      source.x,
      source.y + (sourcePort - 0.5) * sourceCard.height,
      target.x,
      target.y + (targetPort - 0.5) * targetCard.height,
      stroke,
      targetPortCount,
      labelBlocker(label, obstacles),
    ),
  };
}

const nearTipLimit = 96;
const labelGap = 3;
const columnShifts = [0, 8, 16, 24, 32, 48, 64];

type Span = { x: number; width: number };
type BlockedRow = { top: number; bottom: number };
type Candidate = Point & { distance: number };

export function layoutTransfers(inputs: TransferRouteInput[]) {
  const routes = inputs.map((input) => transferRoute(input));
  const curves = routes.map(curveBlockers);
  const layouts = inputs.map((input, index) => {
    const route = routes[index];
    const { arrowBounds } = route.geometry;
    const tip = {
      x: arrowBounds.x + arrowBounds.width,
      y: arrowBounds.y + arrowBounds.height / 2,
    };
    const { width, height } = amountLabelBox(route.label, { x: 0, y: 0 });
    const clearance =
      height / 2 + Math.max(route.stroke, arrowBounds.height) / 2 + labelGap;
    const columns = columnShifts.map((shift) => {
      const column = { x: tip.x - labelGap - shift - width, width };
      const bands = blockedRows(input.obstacles, column, height / 2);
      for (const { span, boxes } of curves) {
        if (intersectsColumn(column, span))
          bands.push(...blockedRows(boxes, column, height / 2));
      }
      return { ...column, bands: bands.sort(byTop), shift };
    });

    function candidates(placed: Box[]) {
      const options: Candidate[] = [];
      for (const column of columns) {
        const extra = blockedRows(placed, column, height / 2);
        const bands = extra.length
          ? [...column.bands, ...extra].sort(byTop)
          : column.bands;
        for (const side of [-1, 1] as const) {
          const start = tip.y + side * clearance;
          const y = firstFreeRow(bands, start, side);
          options.push({
            x: column.x + width / 2,
            y,
            distance: Math.hypot(
              column.shift + labelGap,
              clearance + Math.abs(y - start),
            ),
          });
        }
      }
      return options.sort((a, b) => a.distance - b.distance);
    }

    const nearCount = candidates([]).filter(
      ({ distance }) => distance <= nearTipLimit,
    ).length;
    return { id: input.edge.id, route, tip, nearCount, candidates };
  });
  const placed: Box[] = [];
  const positions = new Map<string, RoutedTransfer>();

  function place(
    layout: (typeof layouts)[number],
    { x, y, distance }: Candidate,
  ) {
    const { id, route, tip } = layout;
    const box = amountLabelBox(route.label, { x, y });
    placed.push(box);
    const labelLeader =
      distance > nearTipLimit
        ? `M${tip.x},${tip.y} L${box.x + box.width - 8},${y + Math.sign(tip.y - y) * (box.height / 2 - 2)}`
        : undefined;
    positions.set(id, {
      ...route,
      geometry: { ...route.geometry, x, y },
      labelLeader,
    });
  }

  // Reserve space for constrained labels first, with stable ties at a merge.
  const ordered = [...layouts].sort(
    (a, b) =>
      a.nearCount - b.nearCount ||
      a.tip.y - b.tip.y ||
      a.tip.x - b.tip.x ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const deferred: typeof layouts = [];
  for (const layout of ordered) {
    const [best] = layout.candidates(placed);
    if (best.distance <= nearTipLimit) place(layout, best);
    else deferred.push(layout);
  }
  // Overflow labels cannot take the remaining near-tip slots from other edges.
  // Each still uses the closest free row in the same fixed set of columns.
  for (const layout of deferred) place(layout, layout.candidates(placed)[0]);
  return new Map(layouts.map(({ id }) => [id, positions.get(id)!]));
}

function intersectsColumn(a: Span, b: Span) {
  return a.x < b.x + b.width + labelGap && b.x < a.x + a.width + labelGap;
}

function blockedRows(boxes: Box[], column: Span, halfHeight: number) {
  const padding = halfHeight + labelGap;
  const rows: BlockedRow[] = [];
  for (const box of boxes) {
    if (intersectsColumn(column, box))
      rows.push({ top: box.y - padding, bottom: box.y + box.height + padding });
  }
  return rows;
}

const byTop = (a: BlockedRow, b: BlockedRow) => a.top - b.top;

function firstFreeRow(bands: BlockedRow[], y: number, side: -1 | 1) {
  // Jump to the boundary of each occupied interval, never step through rows.
  const start = side === -1 ? bands.length - 1 : 0;
  for (let i = start; i >= 0 && i < bands.length; i += side) {
    const { top, bottom } = bands[i];
    if (top < y && y < bottom) y = side === -1 ? top : bottom;
  }
  return y;
}

function curveBlockers({ geometry, stroke }: RoutedTransfer) {
  // Use the bounding boxes of the sampled segments, including the stroke.
  const { arrowBounds, centerline } = geometry;
  const margin = stroke / 2;
  const boxes = [arrowBounds];
  for (let i = 1; i < centerline.length; i++) {
    const from = centerline[i - 1].point;
    const to = centerline[i].point;
    boxes.push({
      x: Math.min(from.x, to.x) - margin,
      y: Math.min(from.y, to.y) - margin,
      width: Math.abs(to.x - from.x) + stroke,
      height: Math.abs(to.y - from.y) + stroke,
    });
  }
  const x = Math.min(...boxes.map((box) => box.x));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  return { boxes, span: { x, width: right - x } };
}
