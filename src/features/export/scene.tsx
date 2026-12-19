import { renderToStaticMarkup } from 'react-dom/server';
import type { Diagram } from '../../types/diagram';
import {
  buildGraph,
  transferInputs,
  type FlowNode,
  type FlowEdge,
} from '../editor/graph';
import { layoutTransfers, type transferRoute } from '../edges/route';
import type { Box } from '../edges/geometry';
import type { NodeSizes, Group } from '../groups/geometry';
import { groupAppearance } from '../groups/presentation';
import {
  layoutTotals,
  totalLineHeight,
  cardFont,
  estimatedTextWidth,
  type MeasureText,
} from '../nodes/sizing';
import { NodeArtwork, priorityBadgeOutset } from '../nodes/artwork';

class Bounds {
  private left = Infinity;
  private top = Infinity;
  private right = -Infinity;
  private bottom = -Infinity;

  include(x: number, y: number, width = 0, height = 0) {
    this.left = Math.min(this.left, x);
    this.top = Math.min(this.top, y);
    this.right = Math.max(this.right, x + width);
    this.bottom = Math.max(this.bottom, y + height);
  }

  path(d: string, radius: number) {
    // The control polygon contains every point on a cubic Bézier curve.
    const numbers = d.match(/[-+]?(?:\d*\.)?\d+(?:e[-+]?\d+)?/gi)!.map(Number);
    for (let i = 0; i < numbers.length; i += 2)
      this.include(
        numbers[i] - radius,
        numbers[i + 1] - radius,
        2 * radius,
        2 * radius,
      );
  }

  frame() {
    if (this.left === Infinity) this.include(0, 0, 1, 1);
    const x = Math.floor(this.left) - 40;
    const y = Math.floor(this.top) - 40;
    return {
      x,
      y,
      width: Math.ceil(this.right) + 40 - x,
      height: Math.ceil(this.bottom) + 40 - y,
    };
  }
}

function groupShape(group: Group, bounds: Bounds, measure: MeasureText) {
  const { x, y } = group.position;
  const { fill, outline } = groupAppearance(group.color);
  bounds.include(x - 1, y - 1, group.width + 2, group.height + 2);
  const width = Math.max(1, group.width - 24);
  const textLength = measure(group.name, 13, true) > width ? width : undefined;
  return (
    <g key={group.id}>
      <rect
        x={x}
        y={y}
        width={group.width}
        height={group.height}
        rx={12}
        fill={fill}
        stroke={outline}
        strokeWidth={1.5}
        strokeDasharray="4 3"
      />
      <text
        x={x + 12}
        y={y + 22}
        fontSize={13}
        fontWeight={700}
        textLength={textLength}
        lengthAdjust="spacingAndGlyphs"
      >
        {group.name}
      </text>
    </g>
  );
}

function nodeShape(
  node: FlowNode,
  { x, y, width, height }: Box,
  bounds: Bounds,
  measure: MeasureText,
) {
  bounds.include(x - 1, y - 1, width + 2, height + 2);
  if (node.data.node.type === 'card' && node.data.node.priority !== undefined)
    bounds.include(x - priorityBadgeOutset, y - priorityBadgeOutset);
  for (const total of layoutTotals(node.data.totals, width, measure)) {
    const left = total.side === 'left' ? total.x : total.x - total.labelWidth;
    bounds.include(
      x + left - 1,
      y + height,
      total.labelWidth + 2,
      totalLineHeight,
    );
  }
  return (
    <NodeArtwork
      key={node.id}
      x={x}
      y={y}
      data={node.data}
      measure={measure}
      size={{ width, height }}
    />
  );
}

function edgeShape(
  flow: FlowEdge,
  route: ReturnType<typeof transferRoute>,
  bounds: Bounds,
  measure: MeasureText,
) {
  const { color } = flow.data!;
  const {
    label: value,
    stroke,
    labelLeader,
    geometry: { body, shaft, arrow, x, y },
  } = route;
  bounds.path(body, stroke / 2);
  bounds.path(shaft, 0);
  bounds.path(arrow, 0);
  if (labelLeader) bounds.path(labelLeader, 0.5);
  const width = measure(value, 13, true) + 4;
  bounds.include(x - width / 2, y - 12, width, 24);
  return {
    line: (
      <g key={flow.id}>
        <path
          className="transfer-body"
          d={body}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
        />
        <path className="transfer-shaft" d={shaft} fill={color} />
        <path className="transfer-arrow" d={arrow} fill={color} />
      </g>
    ),
    label: (
      <g key={flow.id}>
        {labelLeader && (
          <path
            className="transfer-label-leader"
            d={labelLeader}
            fill="none"
            stroke={color}
            strokeDasharray="2 2"
          />
        )}
        <text
          x={x + (width - 4) / 2}
          y={y + 4}
          textAnchor="end"
          fontSize={13}
          fontWeight={650}
          fill="#353a47"
          stroke="white"
          strokeWidth={1.5}
          strokeLinejoin="round"
          paintOrder="stroke"
        >
          {value}
        </text>
      </g>
    ),
  };
}

export function renderSvg(
  diagram: Diagram,
  sizes: NodeSizes | undefined,
  measure: MeasureText = estimatedTextWidth,
  maxSide?: number,
) {
  const graph = buildGraph(diagram, measure, sizes);
  const bounds = new Bounds();
  const groups = graph.groupNodes.map(({ data }) =>
    groupShape(data.group, bounds, measure),
  );
  const routes = layoutTransfers(transferInputs(graph, graph.cards, measure));
  const edges = graph.edges.map((e) =>
    edgeShape(e, routes.get(e.id)!, bounds, measure),
  );
  const cards = graph.nodes.map((n) =>
    nodeShape(n, graph.cards.get(n.id)!, bounds, measure),
  );
  const frame = bounds.frame();
  const scale = maxSide
    ? Math.min(1, maxSide / Math.max(frame.width, frame.height))
    : 1;
  const width = maxSide
    ? Math.max(1, Math.round(frame.width * scale))
    : frame.width;
  const height = maxSide
    ? Math.max(1, Math.round(frame.height * scale))
    : frame.height;
  const svg = renderToStaticMarkup(
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={width}
      height={height}
      viewBox={[frame.x, frame.y, frame.width, frame.height].join(' ')}
      fontFamily={cardFont}
      fill="#1e263a"
    >
      <title>{diagram.name}</title>
      <rect {...frame} fill="white" />
      {groups}
      {edges.map((e) => e.line)}
      {cards}
      {edges.map((e) => e.label)}
    </svg>,
  );
  return svg.replace(
    /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu,
    '�',
  );
}
