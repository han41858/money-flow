import { expect, test, type Locator, type Page } from '@playwright/test';
import { example } from '../src/app/example';
import { amountLabel } from '../src/features/edges/money';
import {
  chooseSavedFlow,
  openAuthenticated,
  openExample,
  seedExample,
} from './exampleFixture';
import { selectNode } from './gestures';

// Keep the fixture's negative coordinates visible on the 1280 × 800 page.
const pasteViewport = { x: 490, y: 320, zoom: 1 };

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
const regions = (page: Page) => page.locator('.react-flow__node-region');

const flowBox = (locator: Locator) =>
  locator.evaluate((element) => {
    const style = getComputedStyle(element);
    const { m41: x, m42: y } = new DOMMatrixReadOnly(style.transform);
    return { x, y, width: element.clientWidth, height: element.clientHeight };
  });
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

async function canvasLimits(page: Page) {
  const area = await box(page.locator('.flow-area'));
  const metrics = await box(page.locator('.metrics'));
  const controls = await box(page.locator('.canvas-controls'));
  const panel = await page.locator('.detail-wrap').boundingBox();
  return {
    left: area.x,
    top: metrics.y + metrics.height,
    right: panel?.x ?? area.x + area.width,
    bottom: controls.y,
  };
}

async function expectInCanvas(page: Page, card: Box) {
  const { left, top, right, bottom } = await canvasLimits(page);
  expect(card.x).toBeGreaterThanOrEqual(left - 1);
  expect(card.y).toBeGreaterThanOrEqual(top - 1);
  expect(card.x + card.width).toBeLessThanOrEqual(right + 1);
  expect(card.y + card.height).toBeLessThanOrEqual(bottom + 1);
}

for (const multiple of [false, true]) {
  test(`노드 ${multiple ? '묶음' : '한 개'} 붙여넣기는 장애물을 피한다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openExample(page, fixture, pasteViewport);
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
    const { left, top, right, bottom } = await canvasLimits(page);
    const transform = await viewport(page).getAttribute('style');
    const added = multiple ? 2 : 1;
    await page.keyboard.press('ControlOrMeta+c');
    await page.keyboard.press('ControlOrMeta+v');
    await expect(cards(page)).toHaveCount(3 + added);
    const copies = (await cards(page).all()).slice(3);
    const sourceAfterPaste = await box(cards(page).first());
    const scale = original[0].width / sourceAfterPaste.width;
    const pasted: Box[] = [];
    for (const copy of copies) {
      const screen = await box(copy);
      await expectInCanvas(page, screen);
      // Compare against the obstacles captured before paste, even after pan/zoom.
      const card = {
        x: original[0].x + (screen.x - sourceAfterPaste.x) * scale,
        y: original[0].y + (screen.y - sourceAfterPaste.y) * scale,
        width: screen.width * scale,
        height: screen.height * scale,
      };
      pasted.push(card);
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
    const fitBeforePaste = pasted.every(
      (card) =>
        card.x >= left &&
        card.y >= top &&
        card.x + card.width <= right &&
        card.y + card.height <= bottom,
    );
    if (fitBeforePaste) {
      await expect(viewport(page)).toHaveAttribute('style', transform!);
    } else {
      await expect(viewport(page)).not.toHaveAttribute('style', transform!);
    }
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
    const firstCopyBoxes = await Promise.all(copies.map(flowBox));
    await page.keyboard.press('ControlOrMeta+v');
    await expect(cards(page)).toHaveCount(3 + added * 2);
    for (const node of (await cards(page).all()).slice(3 + added)) {
      const next = await flowBox(node);
      expect(firstCopyBoxes.some((previous) => overlaps(next, previous))).toBe(
        false,
      );
    }
    await page.keyboard.press('ControlOrMeta+z');
    await expect(cards(page)).toHaveCount(3 + added);
  });
}

for (const multiple of [false, true]) {
  test(`빈자리가 있으면 ${multiple ? '노드 묶음' : '노드'}의 왼쪽을 맞춰 바로 아래에 붙여넣는다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openExample(
      page,
      {
        ...fixture,
        nodes: [
          { ...fixture.nodes[0], position: { x: -180, y: -80 } },
          { ...fixture.nodes[1], position: { x: 100, y: -40 } },
        ],
        edges: [],
        groups: [],
      },
      pasteViewport,
    );
    await expect(page.getByLabel('확대 비율')).toHaveText('100%');
    await selectNode(cards(page).first());
    if (multiple) {
      await selectNode(cards(page).nth(1), { modifiers: ['ControlOrMeta'] });
    }
    const original = await Promise.all((await cards(page).all()).map(flowBox));
    const before = await viewport(page).getAttribute('style');
    await page.keyboard.press('ControlOrMeta+c');
    await page.keyboard.press('ControlOrMeta+v');
    await expect(cards(page)).toHaveCount(multiple ? 4 : 3);
    const first = await flowBox(cards(page).nth(2));
    expect(first.x).toBeCloseTo(original[0].x, 1);
    const bottom = Math.max(
      ...original.slice(0, multiple ? 2 : 1).map(({ y, height }) => y + height),
    );
    expect(first.y).toBeGreaterThanOrEqual(bottom);
    expect(first.y - bottom).toBeLessThan(60);
    if (multiple) {
      const second = await flowBox(cards(page).nth(3));
      expect(second.x - first.x).toBeCloseTo(original[1].x - original[0].x, 1);
      expect(second.y - first.y).toBeCloseTo(original[1].y - original[0].y, 1);
    }
    await expect(viewport(page)).toHaveAttribute('style', before!);
  });
}

test('하위 그룹과 소속 노드를 함께 원본 아래에 붙여넣고 한 번에 취소한다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const parent = {
    ...fixture.groups[0],
    name: '원본 바깥 그룹',
    position: { x: -160, y: -120 },
    width: 320,
    height: 180,
  };
  const child = {
    ...parent,
    id: 'nested',
    name: '원본 하위 그룹',
    parentId: parent.id,
    position: { x: -140, y: -65 },
    width: 240,
    height: 100,
  };
  await openExample(
    page,
    {
      ...fixture,
      groups: [parent, child],
      nodes: [
        {
          ...fixture.nodes[0],
          groupId: child.id,
          position: { x: -125, y: -20 },
        },
      ],
      edges: [],
    },
    pasteViewport,
  );
  await expect(page.getByLabel('확대 비율')).toHaveText('100%');
  const parentRegions = regions(page).filter({ hasText: parent.name });
  const childRegions = regions(page).filter({ hasText: child.name });
  await parentRegions.first().locator('.group-title svg').click();
  await expect(parentRegions.first()).toHaveClass(/\bselected\b/);
  const before = await flowBox(parentRegions.first());
  const beforeChild = await flowBox(childRegions.first());
  const beforeNode = await flowBox(cards(page).first());
  await page.keyboard.press('ControlOrMeta+c');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(regions(page)).toHaveCount(4);
  await expect(cards(page)).toHaveCount(2);
  const after = await flowBox(parentRegions.last());
  const afterChild = await flowBox(childRegions.last());
  const afterNode = await flowBox(cards(page).last());
  expect(after.x).toBeCloseTo(before.x, 1);
  expect(after.y).toBeGreaterThanOrEqual(before.y + before.height);
  expect(after.y - before.y - before.height).toBeLessThan(60);
  for (const [original, copy] of [
    [beforeChild, afterChild],
    [beforeNode, afterNode],
  ]) {
    expect(copy.x - after.x).toBeCloseTo(original.x - before.x, 1);
    expect(copy.y - after.y).toBeCloseTo(original.y - before.y, 1);
  }
  await page.keyboard.press('ControlOrMeta+z');
  await expect(regions(page)).toHaveCount(2);
  await expect(cards(page)).toHaveCount(1);
});

test('원본 아래가 화면 밖이면 붙여넣은 위치로 이동한다', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openExample(
    page,
    { ...fixture, nodes: [fixture.nodes[0]], edges: [], groups: [] },
    pasteViewport,
  );
  await expect(page.getByLabel('확대 비율')).toHaveText('100%');
  await selectNode(cards(page).first());
  await page.keyboard.press('ControlOrMeta+c');
  const canvas = await box(page.locator('.flow-area'));
  const controls = await box(page.locator('.canvas-controls'));
  const original = await box(cards(page).first());
  const pan = controls.y - original.y - original.height - 10;
  await page.mouse.move(canvas.x + 30, original.y);
  await page.mouse.down();
  await page.mouse.move(canvas.x + 30, original.y + pan, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(async () => (await box(cards(page).first())).y)
    .toBeCloseTo(original.y + pan, 0);
  const before = await viewport(page).getAttribute('style');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(cards(page)).toHaveCount(2);
  const [source, copy] = await Promise.all(
    (await cards(page).all()).map(flowBox),
  );
  expect(copy.x).toBeCloseTo(source.x, 1);
  expect(copy.y).toBeGreaterThanOrEqual(source.y + source.height);
  await expect(viewport(page)).not.toHaveAttribute('style', before!);
  await expectInCanvas(page, await box(cards(page).last()));
  await expect(page.getByLabel('확대 비율')).toHaveText('100%');
});

test('화면을 채우는 그룹 밖에 붙여넣고 새 노드를 표시한다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openExample(
    page,
    {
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
    },
    pasteViewport,
  );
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

test('다른 흐름에서는 같은 항목 ID가 있어도 대상 화면의 빈자리를 우선한다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const group = {
    ...fixture.groups[0],
    position: { x: -105, y: -70 },
    width: 210,
    height: 140,
  };
  const source = { ...fixture, nodes: [], edges: [], groups: [group] };
  const target = {
    ...source,
    id: 'paste-placement-target',
    name: '붙여넣기 대상 흐름',
    groups: [
      { ...group, name: '대상 위 그룹', position: { x: -105, y: -1050 } },
      {
        ...group,
        id: 'bottom',
        name: '대상 아래 그룹',
        position: { x: -105, y: 910 },
      },
    ],
  };
  await seedExample(page, source, [target], { [target.id]: pasteViewport });
  await openAuthenticated(page);
  await chooseSavedFlow(page, source.name);
  const sourceRegion = regions(page).filter({ hasText: group.name });
  await sourceRegion.locator('.group-title svg').click();
  await expect(sourceRegion).toHaveClass(/\bselected\b/);
  await page.keyboard.press('ControlOrMeta+c');
  await page.getByRole('button', { name: '내 자금 흐름', exact: true }).click();
  await page
    .locator('.library-list')
    .getByRole('button', { name: `${target.name} 열기`, exact: true })
    .click();
  await expect(regions(page)).toHaveCount(2);
  await expect(page.getByLabel('확대 비율')).toHaveText('100%');
  const before = await viewport(page).getAttribute('style');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(regions(page)).toHaveCount(3);
  const copy = regions(page).filter({ hasText: group.name });
  await expectInCanvas(page, await box(copy));
  await expect(viewport(page)).toHaveAttribute('style', before!);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(regions(page)).toHaveCount(2);
});

test('현재 배율에 들어가지 않는 노드 묶음은 전체가 보이도록 축소한다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openExample(page, { ...fixture, groups: [] }, pasteViewport);
  await expect(page.getByLabel('확대 비율')).toHaveText('100%');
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
