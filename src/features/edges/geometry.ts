import { getBezierPath, Position } from '@xyflow/react';
import { estimatedTextWidth, nodeHeight } from '../nodes/sizing';

const labelFontSize = 13;
export const amountLabelHeight = 22;
const arrowTipGap = 7;
const maxArrowLength = 30;
const arrowLabelClearance = 3;
export const amountLabelGap =
  arrowTipGap + maxArrowLength + arrowLabelClearance;

export function portFraction(index: number, count: number) {
  return (index + 0.5) / count;
}

type Point = { x: number; y: number };

function interpolate(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function offset(point: Point, normal: Point, distance: number): Point {
  return { x: point.x + normal.x * distance, y: point.y + normal.y * distance };
}

function svgPoint({ x, y }: Point) {
  return x + ',' + y;
}

type Cubic = [Point, Point, Point, Point];

function parseCurve(path: string): Cubic {
  const [x0, y0, x1, y1, x2, y2, x3, y3] = path
    .slice(1)
    .split(/[C, ]+/)
    .map(Number);
  return [
    { x: x0, y: y0 },
    { x: x1, y: y1 },
    { x: x2, y: y2 },
    { x: x3, y: y3 },
  ];
}

function taper(
  [start, control1, control2, finish]: Cubic,
  width: number,
  end: number,
) {
  // Allow a longer taper on shallow connections while preserving the full
  // stroke through steep bends and the turn of a backward connection.
  const terminalRun = finish.x - control2.x;
  const backwardRun = Math.max(0, control1.x - control2.x);
  const rise = Math.abs(finish.y - start.y);
  const taperShare = 0.42 / (1 + rise / (2 * Math.max(terminalRun, 1)));
  const turnLimit = terminalRun / (2 * backwardRun + terminalRun);
  const t = 1 - Math.min(taperShare, turnLimit || 0.14);
  const a = interpolate(start, control1, t);
  const b = interpolate(control1, control2, t);
  const c = interpolate(control2, finish, t);
  const d = interpolate(a, b, t);
  const e = interpolate(b, c, t);
  const joint = interpolate(d, e, t);
  const dx = e.x - joint.x;
  const dy = e.y - joint.y;
  const magnitude = Math.hypot(dx, dy);
  const normal = magnitude
    ? { x: -dy / magnitude, y: dx / magnitude }
    : { x: 0, y: 1 };
  const terminalNormal = { x: 0, y: 1 };
  // Overlap the stroke slightly to avoid an antialiased seam at the join.
  const overlap = offset(joint, { x: normal.y, y: -normal.x }, -0.35);
  const side = (sign: number) => [
    svgPoint(offset(overlap, normal, (sign * width) / 2)),
    svgPoint(offset(e, normal, (sign * width) / 2)),
    svgPoint(offset(c, terminalNormal, sign * end)),
    svgPoint(offset(finish, terminalNormal, sign * end)),
  ];
  const [p0, p1, p2, p3] = side(1);
  const [q0, q1, q2, q3] = side(-1);
  return {
    body: `M${svgPoint(start)} C${svgPoint(a)} ${svgPoint(d)} ${svgPoint(joint)}`,
    shaft: `M${p0} C${p1} ${p2} ${p3} L${q3} C${q2} ${q1} ${q0} Z`,
  };
}

export type Box = { x: number; y: number; width: number; height: number };

export function amountLabelBox(text: string, { x, y }: Point): Box {
  const width = estimatedTextWidth(text, labelFontSize) + 8;
  return {
    x: x - width,
    y: y - amountLabelHeight / 2,
    width,
    height: amountLabelHeight,
  };
}

function sampleCurve([start, control1, control2, finish]: Cubic) {
  return Array.from({ length: 65 }, (_, i) => {
    const t = i / 64;
    const u = 1 - t;
    return {
      x:
        u ** 3 * start.x +
        3 * u ** 2 * t * control1.x +
        3 * u * t ** 2 * control2.x +
        t ** 3 * finish.x,
      y:
        u ** 3 * start.y +
        3 * u ** 2 * t * control1.y +
        3 * u * t ** 2 * control2.y +
        t ** 3 * finish.y,
    };
  });
}

export function transferGeometry(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
  width: number,
  targetPortCount: number,
) {
  const tip = targetX - arrowTipGap;
  const pitch = nodeHeight / targetPortCount;
  const half = Math.max(2, Math.min(width / 2 + 4, pitch / 2 - 1));
  const distance = Math.hypot(targetX - sourceX, targetY - sourceY);
  const desiredLength = Math.min(
    maxArrowLength,
    Math.max(19, width * 1.75, distance * 0.04),
  );
  const gap = tip - sourceX;
  const length =
    gap > 0 ? Math.min(desiredLength, Math.max(8, gap * 0.7)) : desiredLength;
  const base = tip - length;
  const curve = {
    sourceX,
    sourceY,
    sourcePosition: Position.Right,
    targetX: base,
    targetY,
    targetPosition: Position.Left,
  };
  const [path] = getBezierPath(curve);
  const cubic = parseCurve(path);
  const end = Math.min(
    width / 2,
    Math.max(1, half - 2),
    Math.max(1, width / 4),
  );
  const { body, shaft } = taper(cubic, width, end);
  const arrow =
    'M ' +
    base +
    ' ' +
    (targetY - half) +
    ' L ' +
    tip +
    ' ' +
    targetY +
    ' L ' +
    base +
    ' ' +
    (targetY + half) +
    ' Z';
  const arrowBounds = {
    x: base,
    y: targetY - half,
    width: length,
    height: half * 2,
  };
  return {
    path,
    body,
    shaft,
    arrow,
    arrowBounds,
    centerline: sampleCurve(cubic),
  };
}
