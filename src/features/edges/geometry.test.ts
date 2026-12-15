import { expect, test } from 'vitest';
import { nodeHeight } from '../nodes/sizing';
import { labelBlocker, portFraction, transferGeometry } from './geometry';
import { edgeWidth } from './money';

test('짧은 노드에 도착하는 굵은 화살촉은 서로 겹치지 않는다', () => {
  const count = 3;
  const width = edgeWidth({ min: 10_000_000, max: 10_000_000 });
  const heads = Array.from({ length: count }, (_, i) => {
    const y = nodeHeight * portFraction(i, count);
    const { arrow } = transferGeometry(0, y, 160, y, width, count);
    return arrow.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
  });
  for (const [i, [base, top, tip, , , bottom]] of heads.entries()) {
    expect(tip - base).toBeGreaterThan(width);
    if (i > 0) expect(top).toBeGreaterThan(heads[i - 1][5]);
    expect(bottom).toBeGreaterThan(top);
  }
});

test('짧은 연결의 금액 레이블은 화살촉 위에서 읽을 수 있다', () => {
  const blocked = labelBlocker('500만', [
    { x: -100, y: 10, width: 100, height: 40 },
    { x: 64, y: 10, width: 100, height: 40 },
  ]);
  const { y } = transferGeometry(0, 30, 64, 30, 14, 1, blocked);
  expect(y).toBeLessThan(14);
});

test.each([
  [160, 60],
  [160, 400],
  [-200, 100],
])('800만 원 연결선은 (%i, %i) 방향에서도 본체 두께를 유지한다', (x, y) => {
  const width = edgeWidth({ min: 8_000_000, max: 8_000_000 });
  const { body, shaft, arrow } = transferGeometry(0, 30, x, 30 + y, width, 3);
  const coordinates = (path: string) =>
    path.match(/-?(?:\d*\.)?\d+(?:e[+-]?\d+)?/gi)!.map(Number);
  const line = coordinates(shaft);
  const head = coordinates(arrow);
  expect(coordinates(body)).toHaveLength(8);
  expect(Math.hypot(line[14] - line[0], line[15] - line[1])).toBeCloseTo(width);
  expect(line[9] - line[7]).toBeLessThan(width);
  expect(line[7]).toBeGreaterThan(head[1]);
  expect(line[9]).toBeLessThan(head[5]);
});

test('500만 원 연결선은 화살촉 앞의 충분한 구간에서 가늘어진다', () => {
  const width = edgeWidth({ min: 5_000_000, max: 5_000_000 });
  const { body, shaft } = transferGeometry(0, 20, 120, 36, width, 2);
  const coords = (path: string) =>
    path.match(/-?(?:\d*\.)?\d+(?:e[+-]?\d+)?/gi)!.map(Number);
  const joinX = coords(body)[6];
  const [x0, y0, , , , , tipX, tipTop, , tipBottom, , , , , x1, y1] =
    coords(shaft);
  expect(tipX - joinX).toBeGreaterThan(width * 2);
  expect(Math.hypot(x1 - x0, y1 - y0)).toBeCloseTo(width);
  expect(tipBottom - tipTop).toBeLessThan(width);
});

test('건너뛰는 연결의 금액은 사이에 있는 카드를 피해 놓는다', () => {
  const card = { x: 160, y: 0, width: 100, height: 40 };
  const blocked = labelBlocker('500만', [card]);
  const free = transferGeometry(0, 20, 420, 20, 8, 1);
  expect(free.x).toBeCloseTo(free.arrowBounds.x / 2);
  expect(blocked(free.x, free.y)).toBe(true);
  const moved = transferGeometry(0, 20, 420, 20, 8, 1, blocked);
  expect(blocked(moved.x, moved.y)).toBe(false);
  expect(moved.y).toBe(20);
  expect(moved.x).toBeLessThan(card.x);
  expect(free.x - moved.x).toBeLessThan(75);
  expect(moved.body).toBe(free.body);
});
