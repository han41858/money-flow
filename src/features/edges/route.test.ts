import { expect, test } from 'vitest';
import { example } from '../../app/example';
import { buildGraph } from '../editor/graph';
import { portSize } from '../nodes/sizing';
import {
  transferRoute,
  layoutTransfers,
  type TransferRouteInput,
} from './route';
import { rectsOverlap } from '../groups/geometry';
import { amountLabelBox } from './geometry';

test('폭 상한을 적용한 실측 카드 크기를 장애물과 캔버스·내보내기 연결점에 동일하게 사용한다', () => {
  const [edge] = example.edges;
  const sizes = new Map([
    [edge.source, { width: 263, height: 64 }],
    [edge.target, { width: 319, height: 52 }],
  ]);
  const graph = buildGraph(example, undefined, sizes);
  const data = graph.edges[0].data!;
  const { sourceCard: source, targetCard: target } = data;
  expect(source).toMatchObject({ ...sizes.get(edge.source), width: 240 });
  expect(target).toMatchObject({ ...sizes.get(edge.target), width: 240 });
  expect(data.obstacles).toContain(source);
  expect(data.obstacles).toContain(target);
  expect(
    transferRoute(data, {
      source: {
        x: source.x + source.width + portSize,
        y: source.y + source.height / 2,
      },
      target: { x: target.x - portSize, y: target.y + target.height / 2 },
    }),
  ).toEqual(transferRoute(data));
});

test('짧거나 역방향인 연결에서도 같은 금액의 레이블을 겹치지 않게 배치한다', () => {
  const sourceCard = { x: 180, y: 100, width: 90, height: 40 };
  const targets = [
    { x: 288, y: 100, width: 90, height: 40 },
    { x: 0, y: 100, width: 90, height: 40 },
  ];
  const obstacles = [sourceCard, ...targets];
  const inputs: TransferRouteInput[] = targets.map((targetCard, index) => ({
    edge: {
      id: `edge-${index}`,
      source: 'source',
      target: `target-${index}`,
      min: 5_000_000,
      max: 5_000_000,
    },
    sourceCard,
    targetCard,
    sourcePort: (index + 0.5) / targets.length,
    targetPort: 0.5,
    targetPortCount: 1,
    obstacles,
  }));
  const routes = [...layoutTransfers(inputs).values()];
  const labels = routes.map(({ label, geometry }) =>
    amountLabelBox(label, geometry),
  );
  expect(routes.map(({ label }) => label)).toEqual(['500만', '500만']);
  expect(rectsOverlap(labels[0], labels[1])).toBe(false);
  for (const label of labels) {
    for (const obstacle of [
      ...obstacles,
      ...routes.map(({ geometry }) => geometry.arrowBounds),
    ]) {
      expect(rectsOverlap(label, obstacle)).toBe(false);
    }
  }
});

test('급경사로 멀리 분기해도 각 금액이 도착 화살촉 근처에 남는다', () => {
  const sourceCard = { x: 0, y: 600, width: 90, height: 40 };
  const targets = [
    { x: 386, y: -420, width: 220, height: 40 },
    { x: 610, y: -400, width: 90, height: 40 },
    ...[730, 800, 870].map((y) => ({ x: 610, y, width: 90, height: 40 })),
  ];
  const amounts = [
    [10_000_000, 10_000_000],
    [4_002_625, 5_802_625],
    [10_000, 10_000],
    [10_000, 10_000],
    [300_000, 500_000],
  ];
  const total = { x: 48, y: 640, width: 42, height: 12 };
  const obstacles = [sourceCard, ...targets, total];
  const inputs: TransferRouteInput[] = targets.map((targetCard, index) => ({
    edge: {
      id: `branch-${index}`,
      source: 'source',
      target: `target-${index}`,
      min: amounts[index][0],
      max: amounts[index][1],
    },
    sourceCard,
    targetCard,
    sourcePort: (index + 0.5) / targets.length,
    targetPort: 0.5,
    targetPortCount: 1,
    obstacles,
  }));
  const routes = layoutTransfers(inputs);
  const reversed = layoutTransfers([...inputs].reverse());
  const labels = [...routes.values()].map(({ label, geometry }) =>
    amountLabelBox(label, geometry),
  );
  const arrows = [...routes.values()].map(
    ({ geometry }) => geometry.arrowBounds,
  );

  for (const [index, input] of inputs.entries()) {
    const route = routes.get(input.edge.id)!;
    const { arrowBounds, y } = route.geometry;
    const label = labels[index];
    const tipX = input.targetCard.x - 7;
    const tipY = input.targetCard.y + input.targetCard.height / 2;
    expect(route).toEqual(reversed.get(input.edge.id));
    expect(route.labelLeader).toBeUndefined();
    expect(arrowBounds.x + arrowBounds.width).toBe(tipX);
    expect(arrowBounds.y + arrowBounds.height / 2).toBe(tipY);
    expect(
      Math.hypot(tipX - label.x - label.width, tipY - y),
    ).toBeLessThanOrEqual(96);
    for (const box of [...obstacles, ...arrows, ...labels]) {
      if (box !== label) expect(rectsOverlap(label, box)).toBe(false);
    }
  }
  // The adjacent upper card blocks the default row. The old scan followed
  // the rising curve backwards past the near-tip limit instead of changing rows.
  expect(routes.get('branch-1')!.label).toBe('4,002,625~5,802,625');
  expect(routes.get('branch-2')!.label).toBe(routes.get('branch-3')!.label);
});

test('기본 금액은 우측 정렬하고 위쪽을 막으면 더 가까운 아래쪽 행을 사용한다', () => {
  const sourceCard = { x: 0, y: 0, width: 90, height: 40 };
  const targetCard = { x: 500, y: 0, width: 90, height: 40 };
  const input: TransferRouteInput = {
    edge: {
      id: 'transfer',
      source: 'source',
      target: 'target',
      min: 10_000,
      max: 10_000,
    },
    sourceCard,
    targetCard,
    sourcePort: 0.5,
    targetPort: 0.5,
    targetPortCount: 1,
    obstacles: [sourceCard, targetCard],
  };
  const normal = layoutTransfers([input]).get(input.edge.id)!;
  const obstacle = { x: 310, y: -100, width: 180, height: 115 };
  const moved = layoutTransfers([
    { ...input, obstacles: [...input.obstacles, obstacle] },
  ]).get(input.edge.id)!;
  const box = amountLabelBox(normal.label, normal.geometry);
  expect(box.x + box.width).toBeCloseTo(targetCard.x - 10);
  expect(box.y + box.height).toBeLessThan(normal.geometry.arrowBounds.y);
  expect(moved.geometry.x).toBe(normal.geometry.x);
  expect(moved.geometry.y - 20).toBeCloseTo(20 - normal.geometry.y);
  expect(moved.labelLeader).toBeUndefined();
  expect(moved.geometry.arrow).toBe(normal.geometry.arrow);
  expect(moved.geometry.body).toBe(normal.geometry.body);
});
