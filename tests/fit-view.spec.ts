import { expect, test, type Page } from '@playwright/test';
import { example } from '../src/app/example';
import { openExample } from './exampleFixture';

async function openConnectedPair(page: Page, distant = false) {
  await openExample(
    page,
    {
      ...example,
      nodes: [
        {
          id: 'account',
          type: 'account',
          name: '계좌',
          position: { x: 0, y: 0 },
        },
        {
          id: 'expense',
          type: 'expense',
          category: 'consumption',
          name: '지출',
          position: distant ? { x: 1600, y: 400 } : { x: 20, y: 96 },
          groupId: distant ? 'remote' : undefined,
        },
      ],
      edges: [
        {
          id: 'transfer',
          source: 'account',
          target: 'expense',
          min: 1000,
          max: 1000,
        },
      ],
      groups: distant
        ? [
            {
              id: 'remote',
              name: '지출 그룹',
              position: { x: 1560, y: 350 },
              width: 300,
              height: 210,
              color: '#86aabe',
            },
          ]
        : [],
    },
    { x: 40, y: 150, zoom: 1 },
  );
  await expect(page.locator('.react-flow__node-money')).toHaveCount(2);
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  await expect(page.getByLabel('확대 비율')).toHaveText('100%');
}

async function geometry(page: Page) {
  return page.evaluate(() => {
    const canvas = document
      .querySelector('.flow-area')!
      .getBoundingClientRect();
    const controls = document
      .querySelector('.canvas-controls')!
      .getBoundingClientRect();
    const summary = document.querySelector('.metrics')!.getBoundingClientRect();
    const inspector = document.querySelector('.editor-area > .detail-wrap');
    const available = {
      left: canvas.left,
      top: Math.max(0, canvas.top, summary.bottom),
      right: Math.min(
        canvas.right,
        inspector?.getBoundingClientRect().left ?? Infinity,
      ),
      bottom: Math.min(canvas.bottom, controls.top, window.innerHeight),
    };
    const boxes = Array.from(
      document.querySelectorAll(
        '.react-flow__node-money, .react-flow__node-region',
      ),
      (node) => node.getBoundingClientRect(),
    );
    const left = Math.min(...boxes.map((box) => box.left));
    const top = Math.min(...boxes.map((box) => box.top));
    const right = Math.max(...boxes.map((box) => box.right));
    const bottom = Math.max(...boxes.map((box) => box.bottom));
    return {
      available,
      bounds: {
        left,
        top,
        right,
        bottom,
        width: right - left,
        height: bottom - top,
      },
    };
  });
}

function fitZoom({ available, bounds }: Awaited<ReturnType<typeof geometry>>) {
  return Math.min(
    2,
    (available.right - available.left - 32) / bounds.width,
    (available.bottom - available.top - 32) / bounds.height,
  );
}

async function expectFitted(
  page: Page,
  before: Awaited<ReturnType<typeof geometry>>,
  zoom: number,
) {
  await expect(page.getByLabel('확대 비율')).toHaveText(
    `${Math.round(zoom * 100)}%`,
  );
  const { available, bounds } = await geometry(page);
  expect(bounds.width / before.bounds.width).toBeCloseTo(zoom, 2);
  expect(bounds.height / before.bounds.height).toBeCloseTo(zoom, 2);
  const gaps = {
    left: bounds.left - available.left,
    right: available.right - bounds.right,
    top: bounds.top - available.top,
    bottom: available.bottom - bounds.bottom,
  };
  expect(Math.min(...Object.values(gaps))).toBeGreaterThanOrEqual(15);
  expect(Math.abs(gaps.left - gaps.right)).toBeLessThan(1);
  expect(Math.abs(gaps.top - gaps.bottom)).toBeLessThan(1);
}

for (const size of [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
]) {
  test(`전체 보기로 가까운 계좌와 지출을 확대한다 (${size.width}×${size.height})`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await openConnectedPair(page);
    const before = await geometry(page);
    const fitted = fitZoom(before);
    expect(fitted).toBeGreaterThan(1);

    const fit = page.getByRole('button', { name: '전체 보기' });
    await fit.click();
    await expectFitted(page, before, fitted);

    await page.getByRole('button', { name: '축소', exact: true }).click();
    await expect
      .poll(
        async () => (await geometry(page)).bounds.width / before.bounds.width,
      )
      .toBeLessThan(fitted);
    await fit.click();
    await expectFitted(page, before, fitted);
  });
}

test('멀리 떨어진 노드와 그룹을 잘리지 않도록 축소한다', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openConnectedPair(page, true);
  await expect(page.locator('.react-flow__node-region')).toBeVisible();
  const before = await geometry(page);
  const fitted = fitZoom(before);
  expect(fitted).toBeLessThan(1);

  await page.getByRole('button', { name: '전체 보기' }).click();
  await expectFitted(page, before, fitted);
});

test('빈 다이어그램의 전체 보기는 배율을 변경하지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const emptyCanvas = page.locator('.empty-canvas');
  await expect(
    emptyCanvas.getByText('수입 노드를 추가해 자금 흐름을 시작하세요.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    emptyCanvas.getByRole('button', {
      name: '편집 도구에서 노드 추가',
      exact: true,
      includeHidden: true,
    }),
  ).toBeHidden();
  await expect(emptyCanvas).toHaveCSS('pointer-events', 'none');
  const zoom = page.getByLabel('확대 비율');
  await expect(zoom).toHaveText('100%');
  await page.getByRole('button', { name: '전체 보기' }).click();
  await expect(zoom).toHaveText('100%');
  expect(errors).toEqual([]);
});
