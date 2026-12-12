import { expect, test } from 'vitest';
import { example } from '../app/example';
import { decodeDiagram } from '../lib/storage/format';
import { nodeSchema } from './diagram';

const card = {
  id: 'priority-card',
  type: 'card' as const,
  name: '테스트 카드',
  position: { x: 0, y: 0 },
};

test('JSON 왕복에서 카드 순위와 미지정 상태를 보존한다', () => {
  const nodes = [
    { ...card, priority: 1 },
    { ...card, id: 'same-priority', priority: 1 },
    { ...card, id: 'unranked' },
  ];
  const diagram = { ...example, nodes, groups: [], edges: [] };
  expect(decodeDiagram(JSON.parse(JSON.stringify(diagram))).nodes).toEqual(
    nodes,
  );
});

test.each([0, 10, 1.5, '1', null])(
  '잘못된 카드 순위 %s를 거부한다',
  (priority) => {
    expect(nodeSchema.safeParse({ ...card, priority }).success).toBe(false);
  },
);

test('카드 외 유형에는 순위를 남기지 않는다', () => {
  expect(
    nodeSchema.parse({ ...card, type: 'account', priority: 9 }),
  ).not.toHaveProperty('priority');
});
