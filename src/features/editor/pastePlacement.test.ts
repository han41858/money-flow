import { expect, test } from 'vitest';
import { example } from '../../app/example';
import { cardSize } from '../nodes/sizing';
import { transferClearance } from './amountSpacing';
import { copyNodes, pasteNodes } from './clipboard';
import { planNodePaste } from './pastePlacement';

const measure = (name: string) => name.length * 8;
const [sample] = example.nodes;
const node = { ...sample, groupId: undefined, position: { x: 0, y: 0 } };
const empty = { ...example, groups: [], edges: [], nodes: [] };
const copied = copyNodes({ ...empty, nodes: [node] }, [node.id])!;
const size = cardSize(node.name, measure);
const sizes = new Map();
const group = (id: string, x: number, width: number) => ({
  ...example.groups[0],
  id,
  parentId: undefined,
  position: { x, y: 0 },
  width,
  height: 200,
});

test('노드 박스와 여백이 들어가는 화면 안의 좁은 틈을 선택한다', () => {
  const left = group('left', 0, 220);
  const x = left.width + transferClearance;
  const right = group('right', x + size.width + transferClearance + 2, 120);
  const diagram = { ...empty, groups: [left, right] };
  const plan = planNodePaste(
    diagram,
    copied,
    { left: 0, top: 0, right: right.position.x + right.width, bottom: 200 },
    sizes,
    measure,
  )!;
  expect(plan.reveal).toBe(false);
  expect(plan.nodes[0].position.x).toBeGreaterThanOrEqual(x);
  expect(plan.nodes[0].position.x).toBeLessThanOrEqual(x + 2);
});

test('화면 전체가 그룹이면 그룹 밖의 빈자리로 옮긴다', () => {
  const diagram = { ...empty, groups: [group('cover', 0, 400)] };
  const plan = planNodePaste(
    diagram,
    copied,
    { left: 0, top: 0, right: 400, bottom: 200 },
    sizes,
    measure,
  )!;
  expect(plan.reveal).toBe(true);
  const { x, y } = plan.nodes[0].position;
  expect(
    x + size.width <= 0 || x >= 400 || y + size.height <= 0 || y >= 200,
  ).toBe(true);
});

test('연속 붙여넣기는 앞서 배치한 노드를 피한다', () => {
  const visible = { left: 0, top: 0, right: 520, bottom: 400 };
  const first = planNodePaste(empty, copied, visible, sizes, measure)!;
  const { change } = pasteNodes(empty, copied, first.center, measure);
  const second = planNodePaste(
    { ...empty, ...change },
    copied,
    visible,
    sizes,
    measure,
  )!;
  expect(second.reveal).toBe(false);
  const a = first.nodes[0].position;
  const b = second.nodes[0].position;
  expect(
    Math.abs(a.x - b.x) >= size.width || Math.abs(a.y - b.y) >= size.height,
  ).toBe(true);
});
