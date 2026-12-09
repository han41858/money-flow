import { openBlank } from './exampleFixture';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { addNode } from './addNode';

const lastName = '목록의 마지막 수입';
const nodeCount = 24;

async function createLongList(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openBlank(page);
  const sidebar = page.getByRole('complementary', { name: '다이어그램 탐색' });
  const add = sidebar.getByRole('button', { name: '노드 추가', exact: true });
  const list = sidebar.locator('.side-content');
  const rows = list.locator('.node-row');

  await addNode(page, '수입');
  await expect(rows).toHaveCount(1);
  expect(await list.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(
    0,
  );
  for (let index = 1; index < nodeCount; index++) {
    await addNode(page, '수입');
  }
  const name = page.getByLabel('이름', { exact: true });
  await name.fill(lastName);
  await name.press('Enter');
  await expect(rows).toHaveCount(nodeCount);
  await expect(rows.last()).toHaveText(lastName);
  await rows.first().click();
  await expect(page.locator('.react-flow__node-money.selected')).toHaveCount(1);
  await expect(
    page.locator('.react-flow__node-money.selected'),
  ).not.toContainText(lastName);
  return { sidebar, list, rows, add };
}

async function wheelToLast(page: Page, rows: Locator) {
  await rows.first().hover();
  await page.mouse.wheel(0, 2000);
  await expect(rows.last()).toBeInViewport({ ratio: 0.95 });
}

test('1280×800에서 목록만 스크롤되고 도구와 캔버스 뷰포트가 유지된다', async ({
  page,
}) => {
  const { sidebar, list, rows, add } = await createLongList(page);
  const canvas = page.locator('.flow-area');
  const viewport = page.locator('.react-flow__viewport');
  const toolBox = await add.boundingBox();
  const canvasBox = await canvas.boundingBox();
  const transform = () =>
    viewport.evaluate((el) => getComputedStyle(el).transform);
  const initialTransform = await transform();

  await wheelToLast(page, rows);
  expect(await list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await sidebar.evaluate((el) => el.scrollTop)).toBe(0);
  expect(await add.boundingBox()).toEqual(toolBox);
  await rows.last().click();
  await expect(page.locator('.react-flow__node-money.selected')).toContainText(
    lastName,
  );
  expect(await canvas.boundingBox()).toEqual(canvasBox);
  expect(await transform()).toBe(initialTransform);
  expect(await add.boundingBox()).toEqual(toolBox);
  await addNode(page, '수입');
  await expect(rows).toHaveCount(nodeCount + 1);
});

test('낮은 화면에서 Tab과 Enter로 목록의 마지막 노드를 선택한다', async ({
  page,
}) => {
  const { list, rows, add } = await createLongList(page);
  await page.setViewportSize({ width: 1280, height: 420 });
  const toolBox = await add.boundingBox();
  await rows.first().focus();
  for (let index = 1; index < nodeCount; index++) {
    await page.keyboard.press('Tab');
  }
  await expect(rows.last()).toBeFocused();
  await expect(rows.last()).toBeInViewport({ ratio: 0.95 });
  expect(await list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await add.boundingBox()).toEqual(toolBox);
  await page.keyboard.press('Enter');
  await expect(page.locator('.react-flow__node-money.selected')).toContainText(
    lastName,
  );
});

test('모바일에서도 도구를 고정한 채 목록을 끝까지 스크롤하고 선택한다', async ({
  page,
}) => {
  await createLongList(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 600 });
  const details = page.getByRole('dialog', { name: '선택한 객체 속성' });
  await expect(details).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();
  await page.getByRole('button', { name: '편집 도구 열기' }).click();
  const panel = page.getByRole('dialog', { name: '편집 도구' });
  const close = panel.getByRole('button', { name: '탐색 닫기' });
  await expect(close).toBeFocused();
  const closeBox = await close.boundingBox();
  const rows = panel.locator('.node-row');
  await wheelToLast(page, rows);
  expect(await close.boundingBox()).toEqual(closeBox);
  await rows.last().click();
  await expect(page.locator('.react-flow__node-money.selected')).toContainText(
    lastName,
  );
});
