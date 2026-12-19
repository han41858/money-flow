import { example } from '../src/app/example';
import { openExample } from './exampleFixture';
import { test, expect, type Locator } from '@playwright/test';
import { point, port, selectNode } from './gestures';

// Force the legacy overlap independently of automatic label placement so
// the test still exercises the port/editor hit-layer ordering.
async function moveOverlay(locator: Locator, x: number, y: number) {
  await locator.evaluate(
    (element, point) => {
      const box = element.getBoundingClientRect();
      const viewport = element.closest('.react-flow__viewport')!;
      const scale = new DOMMatrix(getComputedStyle(viewport).transform).a;
      element.style.translate = `${(point.x - box.x - box.width / 2) / scale}px ${(point.y - box.y - box.height / 2) / scale}px`;
    },
    { x, y },
  );
}

test('모바일에서 축소해도 그룹 안의 연결선 금액을 배경 없이 표시한다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openExample(page, example, { x: -55, y: 100, zoom: 0.55 });
  const label = page.getByRole('button', {
    name: '1,280,000원 ~ 1,580,000원 금액 수정',
  });
  await expect(label).toBeInViewport({ ratio: 1 });
  expect(
    await label.evaluate((element) => element.getBoundingClientRect().width),
  ).toBeLessThan(await label.evaluate((element) => element.clientWidth));
  await expect(label).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(label).toHaveCSS('color', 'rgb(53, 58, 71)');
  await expect(label).toHaveCSS('-webkit-text-stroke-width', '1.5px');
});

test('연결선 레이블에서 고정 금액과 범위를 직접 수정한다', async ({ page }) => {
  await openExample(page);
  const account = page.locator('[data-id="joint"]');
  const totals = account.locator('.node-total > span:first-child');
  await expect(totals).toHaveText(['560만', '228~258만']);
  const card = (await account.locator('.money-node > svg').boundingBox())!;
  const left = (await totals.first().boundingBox())!;
  const right = (await totals.last().boundingBox())!;
  expect(left.x).toBeCloseTo(card.x, 0);
  expect(right.x + right.width).toBeCloseTo(card.x + card.width, 0);
  expect(left.y).toBeCloseTo(right.y, 0);
  await expect(page.locator('[data-id="income-a"] .node-totals')).toHaveCount(
    0,
  );
  await page.getByRole('button', { name: '3,200,000원 금액 수정' }).click();
  const input = page.getByRole('textbox', { name: '연결선 금액 (원)' });
  await expect(input).toHaveValue('3200000');
  await expect(page.locator('.edge-amount-editor')).toHaveCSS(
    'background-color',
    'rgb(255, 255, 255)',
  );
  expect(await input.evaluate((el) => el.clientWidth)).toBeLessThan(110);
  await input.fill('900000~800000');
  await input.press('Enter');
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await input.fill('800000~900000');
  await input.press('Enter');
  const button = page.getByRole('button', {
    name: '800,000원 ~ 900,000원 금액 수정',
  });
  await expect(button).toBeFocused();
  await expect(totals.first()).toHaveText('320~330만');
  await button.click();
  await input.fill('1234');
  await input.press('Escape');
  await expect(button).toBeVisible();
  await button.click();
  await input.fill('700000');
  await input.press('Tab');
  await expect(
    page.getByRole('button', { name: '700,000원 금액 수정' }),
  ).toBeVisible();
  await page.getByRole('button', { name: '실행 취소' }).click();
  await expect(button).toBeVisible();
  await button.click();
  await input.fill('1000000000');
  await input.press('Enter');
  await expect(
    page.getByRole('button', { name: '1,000,000,000원 금액 수정' }),
  ).toBeVisible();
});

test('금액 레이블과 겹친 출발·도착 포트가 연결 조작을 먼저 받는다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const [income, , account] = example.nodes;
  await openExample(page, {
    ...example,
    groups: [],
    nodes: [
      {
        ...income,
        name: '수입',
        groupId: undefined,
        position: { x: 0, y: 100 },
      },
      {
        ...account,
        name: '계좌',
        groupId: undefined,
        position: { x: 500, y: 100 },
      },
      {
        ...income,
        id: 'second-income',
        name: '수입',
        groupId: undefined,
        position: { x: 185, y: 100 },
      },
      {
        ...account,
        id: 'second-account',
        name: '계좌',
        groupId: undefined,
        position: { x: 286, y: 100 },
      },
    ],
    edges: [{ ...example.edges[0], min: 1_200_000, max: 1_500_000 }],
  });
  const outgoing = page.locator('[data-id="second-income"]');
  const incoming = page.locator('[data-id="second-account"]');
  const source = await port(page, outgoing, 'source');
  const target = await port(page, incoming, 'target');
  const label = page.getByRole('button', {
    name: '1,200,000원 ~ 1,500,000원 금액 수정',
  });
  await expect(label).toBeVisible();
  const from = await point(source);
  const to = await point(target);
  await moveOverlay(label, (from.x + to.x) / 2, (from.y + to.y) / 2);
  const labelBox = (await label.boundingBox())!;
  for (const p of [from, to]) {
    expect(p.x).toBeGreaterThan(labelBox.x);
    expect(p.x).toBeLessThan(labelBox.x + labelBox.width);
    expect(p.y).toBeGreaterThan(labelBox.y);
    expect(p.y).toBeLessThan(labelBox.y + labelBox.height);
  }

  await page.keyboard.press('Tab');
  await outgoing.focus();
  await expect(source).toHaveCSS('opacity', '1');
  await outgoing.blur();
  await expect(source).toHaveCSS('opacity', '0');

  await page.mouse.move(from.x, from.y);
  await expect(source).toHaveCSS('opacity', '1');
  expect(
    await source.evaluate(
      (el, p) => document.elementFromPoint(p.x, p.y) === el,
      from,
    ),
  ).toBe(true);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await expect(target).toHaveCSS('opacity', '1');
  expect(
    await target.evaluate(
      (el, p) => document.elementFromPoint(p.x, p.y) === el,
      to,
    ),
  ).toBe(true);
  await page.mouse.up();
  await expect(page.locator('.react-flow__edge')).toHaveCount(2);
  await expect(target).toHaveCSS('opacity', '0');

  await page.getByRole('button', { name: '실행 취소' }).click();
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  await source.click();
  await expect(target).toHaveCSS('opacity', '1');
  await target.click();
  await expect(page.locator('.react-flow__edge')).toHaveCount(2);
});

for (const [direction, y] of [
  ['오르막', 20],
  ['수평', 180],
  ['내리막', 340],
] as const)
  test(`${direction} 연결의 금액을 도착 화살촉 가까이 배치한다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const [source, , target] = example.nodes;
    await openExample(page, {
      ...example,
      groups: [],
      nodes: [
        { ...source, groupId: undefined, position: { x: 0, y: 180 } },
        { ...target, groupId: undefined, position: { x: 440, y } },
      ],
      edges: [{ ...example.edges[0], min: 1_200_000, max: 1_500_000 }],
    });
    const label = page.getByRole('button', {
      name: '1,200,000원 ~ 1,500,000원 금액 수정',
    });
    await expect(label).toBeVisible();
    const card = page.locator(`[data-id="${target.id}"] .money-node > svg`);
    async function expectPortAlignment() {
      const arrowPath = page.locator('.transfer-arrow');
      const zoom = await arrowPath.evaluate(
        (arrow: SVGPathElement) => arrow.getScreenCTM()!.a,
      );
      const arrow = (await arrowPath.boundingBox())!;
      const box = (await label.boundingBox())!;
      expect(
        ((await card.boundingBox())!.x - box.x - box.width) / zoom,
      ).toBeCloseTo(12, 1);
      expect(box.y + box.height / 2).toBeCloseTo(arrow.y + arrow.height / 2, 1);
    }
    await expectPortAlignment();
    if (direction === '수평') {
      const { x, y, width } = (await card.boundingBox())!;
      await page.mouse.move(x + width / 2, y + 2);
      await page.mouse.down();
      await page.mouse.move(x + width / 2 + 60, y + 52, { steps: 10 });
      await page.mouse.up();
      await expect
        .poll(async () => (await card.boundingBox())!.y)
        .toBeGreaterThan(y + 30);
      await expectPortAlignment();
    }
    await expect(label).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  });

test('노드와 겹치는 연결선 금액을 열고 저장할 수 있다', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const [source, , target] = example.nodes;
  await openExample(page, {
    ...example,
    groups: [],
    nodes: [
      { ...source, name: '수입', groupId: undefined, position: { x: 0, y: 0 } },
      {
        ...target,
        name: '계좌',
        groupId: undefined,
        position: { x: 125, y: 20 },
      },
    ],
    edges: [example.edges[0]],
  });
  const label = page.getByRole('button', { name: '3,200,000원 금액 수정' });
  await label.click();
  const input = page.getByRole('textbox', { name: '연결선 금액 (원)' });
  const sourceNode = page.locator('[data-id="income-a"].react-flow__node');
  const card = (await sourceNode.boundingBox())!;
  await moveOverlay(
    page.locator('.edge-amount-editor'),
    card.x + card.width,
    card.y + card.height / 2,
  );
  const box = (await input.boundingBox())!;
  const x = (box.x + card.x + card.width) / 2;
  const y = box.y + box.height / 2;
  expect(x).toBeGreaterThan(box.x);
  expect(x).toBeGreaterThan(card.x);
  expect(y).toBeGreaterThan(card.y);
  expect(y).toBeLessThan(card.y + card.height);
  expect(
    await input.evaluate(
      (el, p) => document.elementFromPoint(p.x, p.y) === el,
      { x, y },
    ),
  ).toBe(true);
  await page.mouse.click(x, y);
  await input.fill('5000000');
  await input.press('Enter');
  await expect(
    page.getByRole('button', { name: '5,000,000원 금액 수정' }),
  ).toBeVisible();
});

test('노드 위를 지나는 연결선이 카드 드래그를 가로채지 않는다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const [source, blocker, target] = example.nodes;
  await openExample(page, {
    ...example,
    groups: [],
    nodes: [
      { ...source, name: '수입', groupId: undefined, position: { x: 0, y: 0 } },
      {
        ...blocker,
        name: '겹친 카드',
        groupId: undefined,
        position: { x: 140, y: 0 },
      },
      {
        ...target,
        name: '계좌',
        groupId: undefined,
        position: { x: 310, y: 0 },
      },
    ],
    edges: [example.edges[0]],
  });
  const card = page.locator('[data-id="income-b"].react-flow__node');
  const box = (await card.boundingBox())!;
  const x = box.x + box.width - 4;
  const y = box.y + box.height / 2;
  await expect
    .poll(() =>
      card.evaluate(
        (el, p) => el.contains(document.elementFromPoint(p.x, p.y)),
        { x, y },
      ),
    )
    .toBe(true);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y + 45, { steps: 10 });
  await page.mouse.up();
  await expect
    .poll(async () => (await card.boundingBox())!.y)
    .toBeGreaterThan(box.y + 20);
  await selectNode(card);
  await expect(card).toHaveClass(/selected/);
});
