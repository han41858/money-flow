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
