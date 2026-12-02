import { expect, test } from 'vitest';
import { example } from '../../app/example';
import { renderSvg } from './scene';
import { amountLabel } from '../edges/money';
import { groupAppearance } from '../groups/presentation';
test('모든 노드·금액·그룹을 순수 SVG로 만들고 XML 문자를 이스케이프한다', () => {
  const svg = renderSvg({ ...example, name: 'A & <B>' }, new Map());
  for (const item of [...example.nodes, ...example.groups])
    expect(svg).toContain(item.name);
  for (const group of example.groups) {
    const { fill, outline } = groupAppearance(group.color);
    expect(svg).toContain(`fill="${fill}" stroke="${outline}"`);
  }
  for (const e of example.edges)
    expect(svg).toContain(amountLabel(e.min, e.max));
  expect(svg.match(/<path\b[^>]*\bclass="transfer-arrow"/g)).toHaveLength(
    example.edges.length,
  );
  for (const icon of [
    'arrow-down-left',
    'landmark',
    'credit-card',
    'receipt-text',
  ])
    expect(svg).toContain('lucide-' + icon);
  for (const subtitle of ['카카오뱅크', '신한카드', '일반 소비', '저축·투자'])
    expect(svg).not.toContain('>' + subtitle + '<');
  expect(svg).toContain('A &amp; &lt;B&gt;');
  expect(svg).not.toMatch(/foreignObject|react-flow/);
});
test('내보낸 노드 합계만 축약하고 연결선 범위는 그대로 표시한다', () => {
  const svg = renderSvg(
    {
      ...example,
      edges: example.edges.map((edge) =>
        edge.id === 'card-payment'
          ? { ...edge, min: 4_002_625, max: 5_802_625 }
          : edge,
      ),
    },
    new Map(),
  );
  expect(svg).toContain('>약 500~680만</text>');
  expect(svg).toContain('>4,002,625~5,802,625</text>');
});

test('음수 좌표에서 측정된 전체 노드와 40px 여백을 포함하고 뷰포트와 무관하다', () => {
  const node = { ...example.nodes[0], position: { x: -470, y: -600 } };
  const d = { ...example, nodes: [node], groups: [], edges: [] };
  const size = new Map([[node.id, { width: 290, height: 170 }]]);
  const svg = renderSvg(d, size);
  expect(svg).toContain('viewBox="-511 -641 372 252"');
  expect(
    renderSvg({ ...d, viewport: { x: 8000, y: 0, zoom: 0.1 } }, size),
  ).toBe(svg);
});

test('썸네일용 SVG는 긴 변을 480px로 줄이고 원래 viewBox와 비율을 유지한다', () => {
  const node = example.nodes[0];
  const diagram = { ...example, nodes: [node], edges: [], groups: [] };
  const sizes = new Map([[node.id, { width: 1800, height: 620 }]]);
  const dimensions = (svg: string) => {
    const [, width, height, viewBox] = svg.match(
      /width="(\d+)" height="(\d+)" viewBox="([^"]+)"/,
    )!;
    return { width: Number(width), height: Number(height), viewBox };
  };
  const original = dimensions(renderSvg(diagram, sizes));
  const scaled = dimensions(renderSvg(diagram, sizes, undefined, 480));
  expect(original.width).toBeGreaterThan(480);
  expect(scaled).toEqual({
    width: 480,
    height: Math.round((original.height * 480) / original.width),
    viewBox: original.viewBox,
  });
});
