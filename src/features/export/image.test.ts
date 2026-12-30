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
    'banknote-coins',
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
test.each([
  '매달 정기적으로 들어오는 기본 급여와 각종 수당을 모두 합친 금액',
  'KoreaInternationalSavingsBankJointAccount',
])('내보낸 카드의 긴 이름을 말줄임 처리한다: %s', (name) => {
  const node = { ...example.nodes[0], name };
  const diagram = { ...example, nodes: [node], groups: [], edges: [] };
  for (const sizes of [
    new Map(),
    new Map([[node.id, { width: 300, height: 40 }]]),
  ]) {
    const svg = renderSvg(diagram, sizes);
    const card = svg.match(
      /<rect x="0.5" y="0.5" width="(\d+)" height="39" rx="8"/,
    );
    expect(card).not.toBeNull();
    expect(Number(card?.[1]) + 1).toBeLessThanOrEqual(240);
    const label = svg.match(/<text\b[^>]*>([^<]+)<\/text>/)?.[1];
    expect(label).toMatch(/^.+…$/);
    expect(name.startsWith(label?.slice(0, -1) ?? '')).toBe(true);
    expect(svg).toContain(`aria-label="${name}"`);
    expect(svg).not.toContain('foreignObject');
  }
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
  const size = new Map([[node.id, { width: 190, height: 170 }]]);
  const svg = renderSvg(d, size);
  expect(svg).toContain('viewBox="-511 -641 272 252"');
  expect(
    renderSvg({ ...d, viewport: { x: 8000, y: 0, zoom: 0.1 } }, size),
  ).toBe(svg);
});

test('SVG와 썸네일의 연결선 금액에는 배경 없이 글자 윤곽만 표시한다', () => {
  for (const target of [undefined, 480]) {
    const svg = renderSvg(example, new Map(), undefined, target);
    const labels = [
      ...svg.matchAll(
        /<g>(<rect[^>]*>)?(<text[^>]*fill="#353a47"[^>]*>[^<]+<\/text>)<\/g>/g,
      ),
    ];
    expect(labels).toHaveLength(example.edges.length);
    expect(svg).not.toContain('transfer-label-leader');
    expect(svg.lastIndexOf('transfer-arrow')).toBeLessThan(
      svg.indexOf('fill="#353a47"'),
    );
    for (const [, background, text] of labels) {
      expect(background).toBeUndefined();
      expect(text).toContain('stroke="white"');
      expect(text).toContain('paint-order="stroke"');
    }
  }
});

test('역방향 연결의 금액을 SVG와 썸네일에서 도착 포트에 정렬한다', () => {
  const diagram = {
    ...example,
    groups: [],
    nodes: [
      {
        id: 'source',
        type: 'income',
        name: '합성 수입',
        position: { x: 615, y: -20 },
      },
      {
        id: 'target',
        type: 'account',
        name: '합성 계좌',
        position: { x: 510, y: -20 },
      },
      {
        id: 'blocker',
        type: 'card',
        name: '가림 카드',
        position: { x: 240, y: -180 },
      },
    ],
    edges: [
      {
        id: 'transfer',
        source: 'source',
        target: 'target',
        min: 5_000_000,
        max: 5_000_000,
      },
    ],
  } satisfies typeof example;
  const sizes = new Map([['blocker', { width: 240, height: 360 }]]);
  const artwork = (svg: string) => svg.match(/<text[^>]*>500만<\/text>/)?.[0];
  const original = artwork(renderSvg(diagram, sizes));
  expect(original).toContain('x="470" y="0"');
  expect(original).toContain('dominant-baseline="central"');
  expect(original).toContain('text-anchor="end"');
  expect(artwork(renderSvg(diagram, sizes, undefined, 480))).toBe(original);
});

test('테두리 없는 우선순위 배지를 SVG와 썸네일 경계에 포함한다', () => {
  const node = {
    id: 'ranked',
    type: 'card' as const,
    name: '테스트 카드',
    position: { x: -470, y: -600 },
    priority: 9,
  };
  const diagram = { ...example, nodes: [node], groups: [], edges: [] };
  const sizes = new Map([[node.id, { width: 190, height: 40 }]]);
  for (const target of [undefined, 480]) {
    const svg = renderSvg(diagram, sizes, undefined, target);
    expect(svg).toContain('viewBox="-517 -647 278 128"');
    expect(svg).toContain('overflow="visible"');
    const circle = svg.match(
      /class="node-priority-badge"[^>]*>(<circle[^>]*>)/,
    );
    expect(circle?.[1]).toContain('fill="#b54808"');
    expect(circle?.[1]).not.toContain('stroke=');
    expect(svg).toContain('>9</text>');
  }
  const unranked = {
    ...diagram,
    nodes: [{ ...node, priority: undefined }],
  };
  expect(renderSvg(unranked, sizes)).not.toContain('node-priority-badge');
});

test('썸네일용 SVG는 긴 변을 480px로 줄이고 원래 viewBox와 비율을 유지한다', () => {
  const node = example.nodes[0];
  const other = { ...example.nodes[1], position: { x: 1800, y: 620 } };
  const diagram = { ...example, nodes: [node, other], edges: [], groups: [] };
  const sizes = new Map();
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

test('월간 요약은 좁은 흐름을 넓히고 긴 범위와 음수 잔액, 상환 0원을 표시한다', () => {
  const diagram = {
    ...example,
    groups: [],
    nodes: [
      {
        id: 'income',
        type: 'income',
        name: '수입',
        position: { x: -20, y: 0 },
      },
      {
        id: 'spending',
        type: 'expense',
        category: 'consumption',
        name: '지출',
        position: { x: 150, y: 0 },
      },
    ],
    edges: [
      {
        id: 'range',
        source: 'income',
        target: 'spending',
        min: 800_000_000_000,
        max: 900_000_000_000,
      },
    ],
  } satisfies typeof example;
  const frame = (svg: string) =>
    /viewBox="([^"]+)"/.exec(svg)![1].split(' ').map(Number);
  const base = renderSvg(diagram, undefined);
  const svg = renderSvg(diagram, undefined, undefined, undefined, true);
  expect(svg.match(/class="summary-card"/g)).toHaveLength(4);
  expect(svg).toContain('800,000,000,000~900,000,000,000<tspan');
  expect(svg).toContain('-100,000,000,000~100,000,000,000<tspan');
  expect(svg).toMatch(/월 대출 상환<\/text><text[^>]*>0<tspan/);
  expect(svg.indexOf('monthly-summary')).toBeLessThan(
    svg.indexOf('transfer-body'),
  );
  expect(frame(svg)[2]).toBeGreaterThan(frame(base)[2]);
  const summaryRects = [
    ...svg.matchAll(
      /class="summary-card"><rect[^>]* y="([^"]+)"[^>]* height="([^"]+)"/g,
    ),
  ];
  expect(summaryRects).toHaveLength(4);
  expect(
    svg.match(/<text[^>]*text-anchor="end"[^>]*font-size="22"/g),
  ).toHaveLength(4);
  const diagramContentTop = frame(base)[1] + 40;
  for (const [, y, height] of summaryRects)
    expect(diagramContentTop - (Number(y) + Number(height))).toBe(40);
  expect(frame(svg)[3]).toBeGreaterThan(frame(base)[3]);
  expect(renderSvg(diagram, undefined, undefined, undefined, false)).toBe(base);
  expect(renderSvg(diagram, undefined, undefined, 480)).not.toContain(
    'monthly-summary',
  );

  const wide = {
    ...diagram,
    nodes: diagram.nodes.map((node, i) => ({
      ...node,
      position: { x: i * 4_000, y: 0 },
    })),
  };
  const wideBase = frame(renderSvg(wide, undefined));
  const wideSummary = frame(
    renderSvg(wide, undefined, undefined, undefined, true),
  );
  expect(wideSummary[2]).toBeGreaterThanOrEqual(wideBase[2]);
  expect(wideSummary[2] - wideBase[2]).toBeLessThan(4);
});
