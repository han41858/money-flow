import type { MeasureText, NodeTotal } from '../nodes/sizing';
import { type Node, type Edge } from '@xyflow/react';
import { exactAmount, sum } from '../edges/money';
import { portFraction } from '../edges/geometry';
import type { transferRoute, TransferRouteInput } from '../edges/route';
import {
  cardSize,
  estimatedTextWidth,
  layoutTotals,
  maxCardWidth,
  totalLineHeight,
} from '../nodes/sizing';
import { strokeColor, tint } from '../../lib/brands/palette';
import type { Diagram, MoneyEdge, MoneyNode } from '../../types/diagram';
import { describe } from '../nodes/presentation';
import { nodeTotalLabel } from '../nodes/totalLabel';
import { relativeTo, type NodeSizes } from '../groups/geometry';
import { groupsInLayerOrder } from '../groups/hierarchy';
import type { RegionNode } from '../groups/GroupRegion';
export type FlowNode = Node<
  {
    node: MoneyNode;
    appearance: ReturnType<typeof describe>;
    inputs: string[];
    outputs: string[];
    totals: NodeTotal[];
    readOnly?: boolean;
    connectionTarget?: boolean;
    portFocused?: boolean;
  },
  'money'
>;
export type FlowEdge = Edge<
  TransferRouteInput & {
    color: string;
    readOnly?: boolean;
    route?: ReturnType<typeof transferRoute>;
  },
  'transfer'
>;

export function transferInputs(
  graph: ReturnType<typeof buildGraph>,
  cards = graph.cards,
  measure: MeasureText = estimatedTextWidth,
): TransferRouteInput[] {
  const totals = graph.nodes.flatMap(({ id, data }) => {
    const card = cards.get(id)!;
    return layoutTotals(data.totals, card.width, measure).map((total) => ({
      x: card.x + total.x - (total.side === 'right' ? total.labelWidth : 0),
      y: card.y + card.height,
      width: total.labelWidth,
      height: totalLineHeight,
    }));
  });
  const obstacles = [...cards.values(), ...totals];
  return graph.edges.map((edge) => ({
    ...edge.data!,
    sourceCard: cards.get(edge.source)!,
    targetCard: cards.get(edge.target)!,
    obstacles,
  }));
}

export function buildGraph(
  diagram: Diagram,
  measure?: MeasureText,
  sizes?: NodeSizes,
) {
  let prefix = 'group:';
  while (diagram.nodes.some((n) => n.id.startsWith(prefix))) prefix += ':';
  const groups = new Map(diagram.groups.map((group) => [group.id, group]));
  const groupNodes: RegionNode[] = groupsInLayerOrder(diagram.groups).map(
    (group) => {
      const parent = group.parentId ? groups.get(group.parentId) : undefined;
      return {
        id: prefix + group.id,
        type: 'region',
        position: parent
          ? relativeTo(group.position, parent.position)
          : group.position,
        parentId: parent ? prefix + parent.id : undefined,
        width: group.width,
        height: group.height,
        data: { group },
        ariaLabel: group.name,
        connectable: false,
        dragHandle: '.group-region',
        zIndex: -1,
      };
    },
  );
  const byGroupId = new Map(groupNodes.map((n) => [n.data.group.id, n]));
  const byId = new Map(diagram.nodes.map((n) => [n.id, n]));

  const incoming = new Map(
    diagram.nodes.map(({ id }) => [id, [] as MoneyEdge[]]),
  );
  const outgoing = new Map(
    diagram.nodes.map(({ id }) => [id, [] as MoneyEdge[]]),
  );
  for (const edge of diagram.edges) {
    incoming.get(edge.target)!.push(edge);
    outgoing.get(edge.source)!.push(edge);
  }

  function sortedPorts(edges: MoneyEdge[], other: 'source' | 'target') {
    return edges
      .sort(
        (a, b) =>
          byId.get(a[other])!.position.y - byId.get(b[other])!.position.y,
      )
      .map((edge) => edge.id);
  }

  const nodes: FlowNode[] = diagram.nodes.map((node) => {
    const parent = node.groupId ? byGroupId.get(node.groupId) : undefined;
    const inputs = incoming.get(node.id)!;
    const outputs = outgoing.get(node.id)!;
    const directions = [
      { direction: '들어온 합계', edges: inputs, side: 'left' },
      { direction: '나간 합계', edges: outputs, side: 'right' },
    ] as const;
    const totals = directions.flatMap(({ direction, edges, side }) => {
      if (edges.length < 2) return [];
      const total = sum(edges);
      return [
        {
          side,
          label: nodeTotalLabel(total.min, total.max),
          description: direction + ' ' + exactAmount(total),
        },
      ];
    });
    return {
      id: node.id,
      type: 'money',
      position: parent
        ? relativeTo(node.position, parent.data.group.position)
        : node.position,
      parentId: parent?.id,
      ariaLabel: node.name,
      domAttributes: {
        'aria-description':
          totals.map(({ description }) => description).join(', ') || undefined,
      },
      zIndex: 2,
      data: {
        node,
        appearance: describe(node, diagram),
        inputs: sortedPorts(inputs, 'source'),
        outputs: sortedPorts(outputs, 'target'),
        totals,
      },
    };
  });
  const byNodeId = new Map(nodes.map((n) => [n.id, n.data]));
  const cards = new Map(
    diagram.nodes.map((node) => {
      const size = sizes?.get(node.id) ?? cardSize(node.name, measure);
      return [
        node.id,
        {
          ...node.position,
          ...size,
          width: Math.min(size.width, maxCardWidth),
        },
      ];
    }),
  );
  const obstacles = [...cards.values()];
  const edges: FlowEdge[] = diagram.edges.map((edge) => {
    const color = strokeColor(
      tint(byNodeId.get(edge.source)!.appearance.color, 0.82),
      '#f1f1f1',
    );
    const outputs = byNodeId.get(edge.source)!.outputs;
    const inputs = byNodeId.get(edge.target)!.inputs;
    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      type: 'transfer',
      data: {
        edge,
        color,
        sourcePort: portFraction(outputs.indexOf(edge.id), outputs.length),
        targetPort: portFraction(inputs.indexOf(edge.id), inputs.length),
        targetPortCount: inputs.length,
        sourceCard: cards.get(edge.source)!,
        targetCard: cards.get(edge.target)!,
        obstacles,
      },
      ariaLabel:
        byId.get(edge.source)!.name + ' → ' + byId.get(edge.target)!.name,
    };
  });
  return { nodes, edges, groupNodes, cards };
}
