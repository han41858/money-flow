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

// Keep curve geometry independent of label placement. Scan each route from
// its destination, avoiding the other routes and labels already placed.
export function layoutTransfers(inputs: TransferRouteInput[]) {
  const routes = inputs.map(transferRouteForLayout);
  const placed: Box[] = [];
  const positions = new Map<string, ReturnType<typeof transferRoute>>();

  for (const { input, route } of routes) {
    const { label, geometry, stroke } = route;
    const size = amountLabelBox(label, { x: 0, y: 0 });
    const clear = (point: Point) => {
      const box = amountLabelBox(label, point);
      return (
        !input.obstacles.some((obstacle) => overlaps(box, obstacle)) &&
        !placed.some((other) => overlaps(box, other)) &&
        !routes.some(
          ({ route: other, envelope }) =>
            overlaps(box, other.geometry.arrowBounds) ||
            (overlaps(box, envelope) && touchesCurve(box, other)),
        )
      );
    };
    const samples = geometry.centerline;
    const end = samples.at(-1)!.point;
    let point: Point | undefined;
    for (const lane of [1, -1, 2, -2, 3, -3]) {
      for (let index = samples.length - 1; index >= 0; index -= 2) {
        const anchor = samples[index].point;
        const atArrow = index === samples.length - 1;
        const distance = size.height / 2 + stroke / 2 + 3;
        const arrowClearance =
          size.height / 2 + geometry.arrowBounds.height / 2 + 3;
        const candidate = {
          x:
            anchor.x +
            (atArrow ? geometry.arrowBounds.width : 0) -
            size.width / 2 -
            3,
          y:
            anchor.y -
            lane * (atArrow ? Math.max(distance, arrowClearance) : distance),
        };
        if (clear(candidate)) {
          point = candidate;
          break;
        }
      }
      if (point) break;
    }
    if (!point) {
      // A dense diagram can occupy every near-curve candidate. Keep the
      // amount at the destination's x-coordinate and find a free row.
      point = { x: end.x - size.width / 2 - 3, y: end.y };
      do {
        point.y -= size.height + 4;
      } while (!clear(point));
    }
    placed.push(amountLabelBox(label, point));
    positions.set(input.edge.id, {
      ...route,
      geometry: { ...geometry, ...point },
    });
  }
  return positions;
}

function overlaps(a: Box, b: Box) {
  return (
    a.x < b.x + b.width + 2 &&
    b.x < a.x + a.width + 2 &&
    a.y < b.y + b.height + 2 &&
    b.y < a.y + a.height + 2
  );
}

function transferRouteForLayout(input: TransferRouteInput) {
  const route = transferRoute(input);
  const points = route.geometry.centerline.map(({ point }) => point);
  const margin = route.stroke / 2;
  const x = Math.min(...points.map((point) => point.x)) - margin;
  const y = Math.min(...points.map((point) => point.y)) - margin;
  return {
    input,
    route,
    envelope: {
      x,
      y,
      width: Math.max(...points.map((point) => point.x)) + margin - x,
      height: Math.max(...points.map((point) => point.y)) + margin - y,
    },
  };
}

function touchesCurve(
  box: Box,
  { geometry, stroke }: ReturnType<typeof transferRoute>,
) {
  const samples = geometry.centerline;
  const margin = stroke / 2;
  let from = samples[0].point;
  for (let index = 1; index < samples.length; index++) {
    const to = samples[index].point;
    const segment = {
      x: Math.min(from.x, to.x) - margin,
      y: Math.min(from.y, to.y) - margin,
      width: Math.abs(to.x - from.x) + stroke,
      height: Math.abs(to.y - from.y) + stroke,
    };
    if (overlaps(box, segment)) return true;
    from = to;
  }
  return false;
}
