import type { MoneyEdge } from '../../types/diagram';
import { portSize } from '../nodes/sizing';
import {
  amountLabelGap,
  amountLabelHeight,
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
};

export function transferRoute(
  {
    edge,
    sourceCard,
    targetCard,
    sourcePort,
    targetPort,
    targetPortCount,
  }: TransferRouteInput,
  handles?: { source: Point; target: Point },
) {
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
  const y = target.y + (targetPort - 0.5) * targetCard.height;
  const stroke = edgeWidth(edge);
  return {
    label: amountLabel(edge.min, edge.max),
    stroke,
    geometry: transferGeometry(
      source.x,
      source.y + (sourcePort - 0.5) * sourceCard.height,
      target.x,
      y,
      stroke,
      targetPortCount,
    ),
    labelPosition: { x: target.x - amountLabelGap, y },
  };
}

const rowSpacing = amountLabelHeight + 2;
type LabelRow = { start: number; end: number; offset: number };

export function layoutTransfers(inputs: TransferRouteInput[]) {
  const routes = new Map<string, ReturnType<typeof transferRoute>>();
  const byTarget = new Map<string, TransferRouteInput[]>();
  for (const input of inputs) {
    routes.set(input.edge.id, transferRoute(input));
    const group = byTarget.get(input.edge.target) ?? [];
    group.push(input);
    byTarget.set(input.edge.target, group);
  }

  for (const group of byTarget.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => a.targetPort - b.targetPort);
    const positions = group.map(
      ({ edge }) => routes.get(edge.id)!.labelPosition,
    );

    // Subtract the required spacing to turn the constraint into ordered
    // offsets. Average conflicting blocks for the smallest total squared shift.
    const rows: LabelRow[] = [];
    for (const [index, { y }] of positions.entries()) {
      const row = { start: index, end: index, offset: y - index * rowSpacing };
      while (rows.length && rows.at(-1)!.offset > row.offset) {
        const above = rows.pop()!;
        const aboveCount = above.end - above.start + 1;
        const rowCount = row.end - row.start + 1;
        row.offset =
          (above.offset * aboveCount + row.offset * rowCount) /
          (aboveCount + rowCount);
        row.start = above.start;
      }
      rows.push(row);
    }
    for (const { start, end, offset } of rows) {
      for (let index = start; index <= end; index++)
        positions[index].y = offset + index * rowSpacing;
    }
  }
  return routes;
}
