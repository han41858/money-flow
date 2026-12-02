import { expect, test, type Locator, type Page } from '@playwright/test';
import { example } from '../src/app/example';
import { amountLabel } from '../src/features/edges/money';
import { openExample } from './exampleFixture';
import { selectNode } from './gestures';

const fixture = {
  ...example,
  nodes: [
    {
      ...example.nodes[0],
      id: 'source',
      name: '복사할 수입',
      position: { x: -425, y: -50 },
      groupId: undefined,
    },
    {
      ...example.nodes[2],
      id: 'target',
      name: '복사할 계좌',
      position: { x: 285, y: -50 },
      groupId: undefined,
    },
    {
      ...example.nodes[1],
      id: 'center',
      name: '중앙 카드',
      position: { x: -65, y: -40 },
      groupId: undefined,
    },
  ],
  edges: [
    { ...example.edges[0], id: 'transfer', source: 'source', target: 'target' },
  ],
  groups: [
    {
      ...example.groups[0],
      id: 'empty-group',
      name: '빈 그룹',
      parentId: undefined,
      position: { x: -183, y: 36 },
      width: 365,
      height: 135,
    },
  ],
};

const cards = (page: Page) => page.locator('.react-flow__node-money');
const viewport = (page: Page) => page.locator('.react-flow__viewport');
const box = async (locator: Locator) => (await locator.boundingBox())!;
type Box = Awaited<ReturnType<typeof box>>;

function overlaps(a: Box, b: Box) {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

async function expectInCanvas(page: Page, card: Box) {
  const area = await box(page.locator('.flow-area'));
  const metrics = await box(page.locator('.metrics'));
  const controls = await box(page.locator('.canvas-controls'));
  const panel = await page.locator('.detail-wrap').boundingBox();
  expect(card.x).toBeGreaterThanOrEqual(area.x - 1);
  expect(card.y).toBeGreaterThanOrEqual(metrics.y + metrics.height - 1);
  expect(card.x + card.width).toBeLessThanOrEqual(
    (panel?.x ?? area.x + area.width) + 1,
  );
  expect(card.y + card.height).toBeLessThanOrEqual(controls.y + 1);
}

for (const multiple of [false, true]) {
  test(`노드 ${multiple ? '묶음' : '한 개'}를 같은 화면의 빈자리에 붙여넣는다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openExample(page, fixture);
    await page.getByRole('button', { name: '100% 배율로 설정' }).click();
    await expect(page.getByLabel('확대 비율')).toHaveText('100%');
    if (!multiple) {
      await page.getByRole('button', { name: '확대', exact: true }).click();
      await expect(page.getByLabel('확대 비율')).not.toHaveText('100%');
      const beforePan = await viewport(page).getAttribute('style');
      const area = await box(page.locator('.flow-area'));
      const x = area.x + 30;
      const y = area.y + 220;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 45, y + 30, { steps: 5 });
      await page.mouse.up();
      await expect(viewport(page)).not.toHaveAttribute('style', beforePan!);
    }
    await selectNode(cards(page).nth(0));
    if (multiple) {
      await selectNode(cards(page).nth(1), {
        modifiers: ['ControlOrMeta'],
      });
      await expect(cards(page).nth(0)).toHaveClass(/\bselected\b/);
      await expect(cards(page).nth(1)).toHaveClass(/\bselected\b/);
    }
    const original = await Promise.all((await cards(page).all()).map(box));
    const group = await box(page.locator('.react-flow__node-region'));
    const { min, max } = fixture.edges[0];
    const label = await box(
      page
        .locator('.react-flow__edgelabel-renderer')
        .getByText(amountLabel(min, max), { exact: true })
        .first(),
    );
    const route = await page
      .locator('.transfer-body')
      .first()
      .evaluate((element) => {
        const path = element as SVGPathElement;
        const matrix = path.getScreenCTM()!;
        const length = path.getTotalLength();
        return Array.from({ length: 201 }, (_, i) => {
          const { x, y } = path
            .getPointAtLength((length * i) / 200)
            .matrixTransform(matrix);
          return { x, y };
        });
      });
    const transform = await viewport(page).evaluate(
      (element) => (element as HTMLElement).style.transform,
    );
    const added = multiple ? 2 : 1;
    await page.keyboard.press('ControlOrMeta+c');
    await page.keyboard.press('ControlOrMeta+v');
    await expect(cards(page)).toHaveCount(3 + added);
    const pasted = await Promise.all(
      (await cards(page).all()).slice(3).map(box),
    );
    for (const card of pasted) {
      await expectInCanvas(page, card);
      expect(
        [...original, group, label].some((obstacle) =>
          overlaps(card, obstacle),
        ),
      ).toBe(false);
      expect(
        route.some(
          ({ x, y }) =>
            x > card.x &&
            x < card.x + card.width &&
            y > card.y &&
            y < card.y + card.height,
        ),
      ).toBe(false);
    }
    await expect(viewport(page)).toHaveCSS('transform', /matrix/);
    expect(
      await viewport(page).evaluate(
        (element) => (element as HTMLElement).style.transform,
      ),
    ).toBe(transform);
    if (multiple) {
      expect(pasted[1].x - pasted[0].x).toBeCloseTo(
        original[1].x - original[0].x,
        0,
      );
      expect(pasted[1].y - pasted[0].y).toBeCloseTo(
        original[1].y - original[0].y,
        0,
      );
      await expect(page.locator('.react-flow__edge')).toHaveCount(2);
    }
    await page.keyboard.press('ControlOrMeta+v');
    await expect(cards(page)).toHaveCount(3 + added * 2);
    for (const node of (await cards(page).all()).slice(3 + added)) {
      const next = await box(node);
      expect(pasted.some((previous) => overlaps(next, previous))).toBe(false);
    }
    await page.keyboard.press('ControlOrMeta+z');
    await expect(cards(page)).toHaveCount(3 + added);
  });
}

test('화면을 채우는 그룹 밖에 붙여넣고 새 노드를 표시한다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openExample(page, {
    ...fixture,
    edges: [],
    nodes: [{ ...fixture.nodes[0], position: { x: -65, y: -40 } }],
    groups: [
      {
        ...fixture.groups[0],
        position: { x: -1500, y: -1200 },
        width: 3000,
        height: 2400,
      },
    ],
  });
  await page.getByRole('button', { name: '100% 배율로 설정' }).click();
  await expect(page.getByLabel('확대 비율')).toHaveText('100%');
  await selectNode(cards(page).first());
  const transform = await viewport(page).evaluate(
    (element) => (element as HTMLElement).style.transform,
  );
  await page.keyboard.press('ControlOrMeta+c');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(cards(page)).toHaveCount(2);
  await expect
    .poll(() =>
      viewport(page).evaluate(
        (element) => (element as HTMLElement).style.transform,
      ),
    )
    .not.toBe(transform);
  const pasted = await box(cards(page).last());
  expect(
    overlaps(pasted, await box(page.locator('.react-flow__node-region'))),
  ).toBe(false);
  await expectInCanvas(page, pasted);
  await expect(page.getByLabel('확대 비율')).toHaveText('100%');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cards(page)).toHaveCount(1);
});

test('현재 배율에 들어가지 않는 노드 묶음은 전체가 보이도록 축소한다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openExample(page, { ...fixture, groups: [] });
  await page.getByRole('button', { name: '100% 배율로 설정' }).click();
  await selectNode(cards(page).nth(0));
  await selectNode(cards(page).nth(1), { modifiers: ['ControlOrMeta'] });
  await expect(cards(page).nth(0)).toHaveClass(/\bselected\b/);
  await expect(cards(page).nth(1)).toHaveClass(/\bselected\b/);
  await page.keyboard.press('ControlOrMeta+c');

  const zoom = page.getByLabel('확대 비율');
  const zoomIn = page.getByRole('button', { name: '확대', exact: true });
  for (let i = 0; i < 4; i++) await zoomIn.click();
  const before = await zoom.innerText();
  const first = await box(cards(page).nth(0));
  const second = await box(cards(page).nth(1));
  expect(second.x + second.width - first.x).toBeGreaterThan(1280);

  await page.keyboard.press('ControlOrMeta+v');
  await expect(cards(page)).toHaveCount(5);
  await expect(zoom).not.toHaveText(before);
  expect(parseInt(await zoom.innerText(), 10)).toBeLessThan(
    parseInt(before, 10),
  );
  for (const card of (await cards(page).all()).slice(3))
    await expectInCanvas(page, await box(card));
});
