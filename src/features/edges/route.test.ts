import { expect, test } from 'vitest';
import { portFraction } from './geometry';
import {
  layoutTransfers,
  transferRoute,
  type TransferRouteInput,
} from './route';

const sourceCard = { x: -200, y: -400, width: 120, height: 40 };

function input(
  id: string,
  targetCard: TransferRouteInput['targetCard'],
  { index = 0, count = 1, target = id } = {},
): TransferRouteInput {
  return {
    edge: { id, source: 'income', target, min: 500, max: 500 },
    sourceCard,
    targetCard,
    sourcePort: 0.5,
    targetPort: portFraction(index, count),
    targetPortCount: count,
  };
}

test('급경사, 굵은 선, 범위 금액과 역방향 연결이 같은 도착 X에 우측 정렬한다', () => {
  const card = { x: 500, y: -200, width: 100, height: 40 };
  const steep = input('steep', { ...card, y: 940 });
  const thick = input('thick', { ...card, y: 500 });
  const back = input('back', card);
  thick.edge = { ...thick.edge, min: 8_000_000, max: 16_000_000 };
  back.sourceCard = { ...sourceCard, x: 900 };
  const inputs = [steep, thick, back];
  const routes = layoutTransfers(inputs);
  expect(routes.get('steep')!.stroke).toBeLessThan(routes.get('thick')!.stroke);
  for (const entry of inputs) {
    const route = routes.get(entry.edge.id)!;
    expect(route.labelPosition).toEqual({
      x: card.x - 40,
      y: entry.targetCard.y + 20,
    });
    expect(
      route.geometry.arrowBounds.x - route.labelPosition.x,
    ).toBeGreaterThanOrEqual(3);
    expect(route.geometry).toEqual(transferRoute(entry).geometry);
  }
});

test('한 노드의 겹치는 금액만 포트 순서대로 최소 간격을 확보한다', () => {
  const card = { x: 500, y: 0, width: 100, height: 40 };
  const group = Array.from({ length: 3 }, (_, index) =>
    input(String(index), card, { index, count: 3, target: 'merge' }),
  );
  const adjacent = input('adjacent', { ...card, y: 24 });
  const inputs = [group[2], adjacent, group[0], group[1]];
  const routes = layoutTransfers(inputs);
  expect(group.map(({ edge }) => routes.get(edge.id)!.labelPosition)).toEqual([
    { x: 460, y: -4 },
    { x: 460, y: 20 },
    { x: 460, y: 44 },
  ]);
  expect(routes.get('adjacent')!.labelPosition).toEqual({ x: 460, y: 44 });
  expect(layoutTransfers([...inputs].reverse())).toEqual(routes);
});

test('유입 포트 사이에 공간이 충분하면 이동하지 않는다', () => {
  const card = { x: 500, y: 0, width: 100, height: 80 };
  const inputs = [0, 1].map((index) =>
    input(String(index), card, { index, count: 2, target: 'merge' }),
  );
  expect(
    [...layoutTransfers(inputs).values()].map(
      ({ labelPosition }) => labelPosition.y,
    ),
  ).toEqual([20, 60]);
});
