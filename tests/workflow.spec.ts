import { addNode } from './addNode';
import {
  chooseSavedFlow,
  openAuthenticated,
  openBlank,
  openExample,
} from './exampleFixture';
import { test, expect } from '@playwright/test';
import { connect, point, selectNode } from './gestures';
test('새 가계 흐름을 작성하고 그룹·금액을 복원한 뒤 읽기 전용 링크와 이미지로 전달한다', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1680, height: 1000 });
  await openBlank(page);
  for (const [kind, name] of [
    ['수입', '급여 A'],
    ['계좌', '공동 통장'],
  ]) {
    await addNode(page, kind);
    await page.getByLabel('이름', { exact: true }).fill(name);
    await page.getByLabel('이름', { exact: true }).press('Enter');
  }
  const node = (name: string) =>
    page.locator('.react-flow__node-money').filter({ hasText: name });
  await connect(page, node('급여 A'), node('공동 통장'));
  const path = page.locator('.react-flow__edge-path');
  const shaft = page.locator('.transfer-shaft');
  const initial = await shaft.getAttribute('d');
  await page.getByLabel('월 금액 (원)').fill('8000000');
  await page.getByLabel('월 금액 (원)').press('Enter');
  await expect(shaft).not.toHaveAttribute('d', initial!);
  await expect(page.locator('.transfer-body')).not.toHaveAttribute(
    'stroke-width',
    '2',
  );
  for (const [member, name] of [
    ['급여 A', '개인 A'],
    ['공동 통장', '공동 자금'],
  ]) {
    await selectNode(node(member));
    await page.getByRole('button', { name: '그룹 추가' }).click();
    await page
      .getByRole('textbox', { name: '그룹 이름', exact: true })
      .fill(name);
    await page
      .getByRole('textbox', { name: '그룹 이름', exact: true })
      .press('Enter');

    const group = page
      .locator('.react-flow__node-region')
      .filter({ hasText: name });
    const card = node(member);
    const bounds = (await card.boundingBox())!;
    // 이름 편집 영역을 피해 카드 위쪽을 잡고, 카드 중심을 그룹에 놓는다.
    await card.hover({ position: { x: bounds.width / 2, y: 2 } });
    const target = await point(group);
    await page.mouse.down();
    await page.mouse.move(target.x, target.y - bounds.height / 2 + 2, {
      steps: 15,
    });
    await page.mouse.up();
    await selectNode(card);
    await expect(
      page.locator('.property').filter({ hasText: '소속 그룹' }),
    ).toContainText(name);
  }
  const handle = page.locator('.group-title').filter({ hasText: '공동 자금' });
  const start = await point(handle);
  const before = await point(node('공동 통장'));
  const oldPath = await path.getAttribute('d');
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 65, start.y + 42, { steps: 15 });
  await page.mouse.up();
  expect((await point(node('공동 통장'))).x - before.x).toBeGreaterThan(50);
  await expect(path).not.toHaveAttribute('d', oldPath!);
  await page
    .getByRole('status')
    .filter({ hasText: '클라우드에 저장됨' })
    .waitFor();
  await page.reload();
  await chooseSavedFlow(page, '새 자금 흐름');
  await expect(handle).toBeVisible();
  await expect(page.getByText('800만', { exact: true })).toBeVisible();
  await selectNode(node('공동 통장'));
  await expect(
    page.locator('.property').filter({ hasText: '소속 그룹' }),
  ).toContainText('공동 자금');
  await page.getByRole('button', { name: '공유', exact: true }).click();
  await page.getByRole('button', { name: '공유 링크 만들기' }).click();
  const url = await page.getByLabel('읽기 전용 주소').inputValue();
  const shared = await context.newPage();
  await openAuthenticated(shared, new URL(url).hash);
  await expect(shared.getByText('Money Flow · 읽기 전용')).toBeVisible();
  await shared
    .getByLabel('항목 찾기')
    .selectOption({ label: '급여 A → 공동 통장' });
  await expect(shared.getByRole('region', { name: '선택 상세' })).toContainText(
    '8,000,000원',
  );
  await shared.close();
  for (const format of ['SVG', 'PNG']) {
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: format + ' 저장' }).click();
    expect((await download).suggestedFilename()).toBe(
      '새 자금 흐름.' + format.toLowerCase(),
    );
  }
  await page.getByRole('button', { name: '공유 창 닫기' }).click();
  await page.getByRole('button', { name: '내 자금 흐름', exact: true }).click();
  await expect(page.locator('.library-list button')).toHaveCount(1);
});
test('키보드로 대상 노드 선택·연결·이동·실행 취소가 가능하다', async ({
  page,
}) => {
  await openExample(page);
  await page.getByRole('button', { name: '급여 A', exact: true }).focus();
  await page.keyboard.press('Enter');
  const select = page.getByLabel('연결할 노드');
  await select.focus();
  await select.press('Home');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: '연결 추가' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('heading', { name: '연결선 상세' }),
  ).toBeVisible();
  await expect(page.locator('.react-flow__edge')).toHaveCount(7);
  const salary = page.locator('[data-id="income-a"]');
  await salary.focus();
  await page.keyboard.press('Enter');
  const before = await salary.evaluate((el) => el.style.transform);
  await page.keyboard.press('ArrowRight');
  await expect
    .poll(() => salary.evaluate((el) => el.style.transform))
    .not.toBe(before);
  await page.keyboard.press('Control+z');
  await expect
    .poll(() => salary.evaluate((el) => el.style.transform))
    .toBe(before);
});
test('모바일과 태블릿 편집기 헤더의 버튼을 한 줄로 표시한다', async ({
  page,
}) => {
  await openExample(page);
  const header = page.locator('.topbar');
  const actions = ['공유', '내 자금 흐름', '새로 만들기'].map((name) =>
    header.getByRole('button', { name, exact: true }),
  );
  for (const width of [
    320, 390, 560, 561, 640, 720, 721, 768, 800, 900, 960, 1024, 1280,
  ]) {
    await page.setViewportSize({ width, height: 800 });
    const headerBox = (await header.boundingBox())!;
    for (const action of actions) {
      await expect(action.locator('svg')).toBeVisible();
      const label = action.locator('span');
      if (width <= 720) await expect(label).toBeHidden();
      else {
        await expect(label).toBeVisible();
        const lines = await label.evaluate((element) => {
          const range = document.createRange();
          range.selectNodeContents(element);
          return range.getClientRects().length;
        });
        expect(lines, `button label at ${width}px`).toBe(1);
      }
      const box = (await action.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(headerBox.y);
      expect(box.y + box.height).toBeLessThanOrEqual(
        headerBox.y + headerBox.height,
      );
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }

    const wordmarkRight = await header.locator('.brand').evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getBoundingClientRect().right;
    });
    const undo = await header
      .getByRole('button', { name: '실행 취소' })
      .boundingBox();
    const redo = await header
      .getByRole('button', { name: '다시 실행' })
      .boundingBox();
    expect(undo!.x).toBeGreaterThanOrEqual(wordmarkRight);
    expect(redo!.x).toBeGreaterThanOrEqual(undo!.x + undo!.width);
  }
});

test('320px 화면의 도구 패널이 포커스를 유지하고 Esc로 닫히며 공유 화면을 탐색한다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await openExample(page);
  const trigger = page.getByRole('button', { name: '편집 도구 열기' });
  await expect(trigger.locator('.lucide-panel-left')).toBeVisible();
  const tab = (await trigger.boundingBox())!;
  const canvas = (await page.locator('#editor-main').boundingBox())!;
  const controls = (await page.locator('.canvas-controls').boundingBox())!;
  expect(tab.x).toBe(canvas.x);
  expect(controls.x).toBeGreaterThan(tab.x + tab.width);
  expect(controls.x + controls.width).toBeGreaterThan(canvas.width - 24);
  await trigger.focus();
  await page.keyboard.press('Enter');
  const tools = page.getByRole('dialog', { name: '편집 도구' });
  await expect(tools).toBeVisible();
  const motion = () =>
    tools.evaluate((panel) => [
      getComputedStyle(panel).animationName,
      getComputedStyle(panel, '::backdrop').animationName,
    ]);
  expect(await motion()).toEqual([
    'mobile-tools-slide-in',
    'mobile-tools-backdrop-in',
  ]);
  await tools.evaluate(async (panel) => {
    await Promise.all(
      panel.getAnimations().map((animation) => animation.finished),
    );
  });
  const header = (await page.locator('.topbar').boundingBox())!;
  const panel = (await tools.boundingBox())!;
  expect(panel.y).toBe(header.y + header.height);
  expect(panel.width).toBeLessThan(250);
  const addTools = tools.locator('.add-tools');
  await expect(addTools.getByRole('button')).toHaveCount(1);
  const addNode = addTools.getByRole('button', {
    name: '노드 추가',
    exact: true,
  });
  await expect(addNode).toBeVisible();
  const addButton = (await addNode.boundingBox())!;
  expect(addButton.x).toBeGreaterThanOrEqual(panel.x);
  expect(addButton.x + addButton.width).toBeLessThanOrEqual(
    panel.x + panel.width,
  );
  await expect(tools.getByRole('button', { name: '탐색 닫기' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();

  const share = page.getByRole('button', { name: '공유', exact: true });
  const sharePoint = await point(share);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await trigger.click();
  await expect(tools).toBeVisible();
  expect(await motion()).toEqual(['none', 'none']);
  await page.mouse.click(sharePoint.x, sharePoint.y);
  await expect(tools).toBeHidden();
  await expect(trigger).toBeFocused();
  await share.click();
  await page.getByRole('button', { name: '공유 링크 만들기' }).click();
  await page.goto(await page.getByLabel('읽기 전용 주소').inputValue());
  await page.getByLabel('항목 찾기').selectOption({ label: '생활비 카드' });
  await expect(page.getByRole('region', { name: '선택 상세' })).toContainText(
    '신한카드',
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
});

test('큰 화면에서도 캔버스 컨트롤은 오른쪽에 있고 속성 패널을 피한다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openExample(page);
  await expect(
    page.getByLabel('다이어그램 탐색').locator('.lucide-panel-left'),
  ).toBeVisible();
  const controls = page.locator('.canvas-controls');
  const canvas = (await page.locator('#editor-main').boundingBox())!;
  const before = (await controls.boundingBox())!;
  expect(canvas.x + canvas.width - before.x - before.width).toBeLessThan(24);
  await page
    .getByRole('button', { name: '공동 생활비 통장', exact: true })
    .first()
    .click();
  const inspector = (await page.locator('.detail-wrap').boundingBox())!;
  const after = (await controls.boundingBox())!;
  const gap = inspector.x - after.x - after.width;
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThan(24);
});

test('캔버스 컨트롤의 기능 이름을 마우스와 키보드로 볼 수 있다', async ({
  page,
}) => {
  await openExample(page);
  const controls = page.locator('.canvas-controls');
  const zoomOut = controls.getByRole('button', { name: '축소' });
  const zoomValue = controls.getByRole('button', { name: '확대 비율' });
  const zoomIn = controls.getByRole('button', { name: '확대', exact: true });
  const tooltip = (button: typeof zoomOut) =>
    button.evaluate((el) => {
      const style = getComputedStyle(el, '::after');
      return [style.visibility, style.content];
    });

  expect(await tooltip(zoomOut)).toEqual(['hidden', '"축소"']);
  await zoomOut.hover();
  expect(await tooltip(zoomOut)).toEqual(['visible', '"축소"']);
  await page.mouse.move(0, 0);
  await zoomOut.focus();
  await page.keyboard.press('Tab');
  await expect(zoomValue).toBeFocused();
  expect(await tooltip(zoomValue)).toEqual(['visible', '"배율 입력"']);
  await page.keyboard.press('Tab');
  await expect(zoomIn).toBeFocused();
  expect(await tooltip(zoomIn)).toEqual(['visible', '"확대"']);
});
