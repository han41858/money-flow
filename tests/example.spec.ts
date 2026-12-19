import { addNode } from './addNode';
import { openExample } from './exampleFixture';
import { test, expect } from '@playwright/test';
import { selectNode, zoomToNode } from './gestures';
test('예제의 월간 자금 흐름을 탐색한다', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openExample(page);
  await expect(page.locator('.workspace-title')).toHaveText(
    '우리 집 자금 흐름',
  );
  const main = page.getByRole('main', { name: '우리 집 자금 흐름' });
  await expect(main).toBeVisible();
  await expect(main.getByText('흐름도', { exact: true })).toHaveCount(0);
  await expect(main.getByText('월 기준 · KRW')).toHaveCount(0);
  await expect(main.locator('.metrics')).toHaveCSS('position', 'absolute');
  const canvasBox = (await main.locator('.flow-area').boundingBox())!;
  const mainBox = (await main.boundingBox())!;
  for (const side of ['x', 'y', 'width', 'height'] as const)
    expect(Math.abs(canvasBox[side] - mainBox[side])).toBeLessThan(1);
  await expect(main.getByText('월간 계획', { exact: true })).toHaveCount(0);
  await expect(
    main.getByText('우리 집 자금 흐름', { exact: true }),
  ).toHaveCount(0);
  const navigation = page.getByRole('complementary', {
    name: '다이어그램 탐색',
  });
  await expect(navigation.getByText('노드 7개 · 연결 6개')).toBeVisible();
  await expect(navigation.getByRole('status')).toHaveText('클라우드에 저장됨');
  await expect(
    main.getByText(/노드의 연결점을 끌거나|노드 7개|클라우드에 저장됨/),
  ).toHaveCount(0);
  const nodes = page.locator('.react-flow__node-money');
  const edges = page.locator('.react-flow__edge');
  await expect(nodes).toHaveCount(7);
  await expect(nodes.filter({ hasText: '급여 A' })).toBeVisible();
  await expect(nodes.filter({ hasText: '급여 B' })).toBeVisible();
  await expect(page.locator('.react-flow__node-region')).toHaveText([
    '개인 A',
    '개인 B',
    '공동 자금',
  ]);
  await expect(edges).toHaveCount(6);
  for (const node of await nodes.all()) await expect(node).toBeInViewport();
  await selectNode(nodes.filter({ hasText: '공동 생활비 통장' }));
  const sidebar = page.getByRole('complementary', { name: '속성 패널' });
  await expect(sidebar.getByText('5,600,000원')).toBeVisible();
  await sidebar.getByRole('button', { name: '생활비 카드' }).click();
  await expect(
    sidebar.getByRole('heading', { name: '연결선 상세' }),
  ).toBeVisible();
  await expect(sidebar.getByLabel('월 최소 금액 (원)')).toHaveValue('1280000');
  await sidebar.getByRole('button', { name: '속성 닫기' }).click();
  const zoom = page.getByLabel('확대 비율');
  const initial = await zoom.innerText();
  await page.getByRole('button', { name: '확대', exact: true }).click();
  await expect(zoom).not.toHaveText(initial);
  const zoomed = await zoom.innerText();
  await page.getByRole('button', { name: '전체 보기' }).click();
  await expect(zoom).not.toHaveText(zoomed);
  for (const node of await nodes.all()) await expect(node).toBeInViewport();
  await page.getByRole('button', { name: '격자 표시' }).click();
  await expect(page.locator('.react-flow__background')).toHaveCount(0);
  expect(errors).toEqual([]);
});

for (const [width, height] of [
  [1280, 800],
  [390, 844],
]) {
  test(`${width}×${height}에서 확대 컨트롤이 화면 안에 표시된다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await openExample(page);
    const controls = page.locator('.canvas-controls');
    const names = ['축소', '확대', '전체 보기', '자동 정렬', '격자 표시'];
    for (const name of names) {
      await expect(
        controls.getByRole('button', { name, exact: true }),
      ).toBeVisible();
    }
    const zoom = controls.getByLabel('확대 비율');
    await expect(zoom).toBeVisible();
    await expect(controls).toBeInViewport({ ratio: 1 });
    const before = await controls.boundingBox();
    await zoom.click();
    const input = controls.getByRole('textbox', { name: '확대 비율' });
    await expect(input).toBeVisible();
    await expect(controls).toBeInViewport({ ratio: 1 });
    const bar = (await controls.boundingBox())!;
    const field = (await input.boundingBox())!;
    expect(bar).toEqual(before);
    expect(field.x).toBeGreaterThanOrEqual(bar.x);
    expect(field.x + field.width).toBeLessThanOrEqual(bar.x + bar.width);
    expect(field.y).toBeGreaterThanOrEqual(bar.y);
    expect(field.y + field.height).toBeLessThanOrEqual(bar.y + bar.height);
    await input.press('Escape');
    await expect(controls.locator('button')).toHaveCount(names.length + 1);
  });
}

test('배율 입력 중 편집기 단축키로 선택한 노드를 삭제하지 않는다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openExample(page);
  const nodes = page.locator('.react-flow__node-money');
  const account = nodes.filter({ hasText: '공동 생활비 통장' });
  await selectNode(account);
  await expect(account).toHaveClass(/\bselected\b/);
  await page.getByLabel('확대 비율').click();
  const input = page.getByRole('textbox', { name: '확대 비율' });
  await expect(input).toBeFocused();
  await input.press('Backspace');
  await expect(input).toHaveValue('');
  await input.press('Delete');
  await input.press('Control+z');
  await expect(account).toHaveClass(/\bselected\b/);
  await expect(nodes).toHaveCount(7);
  await input.press('Escape');
  await expect(account).toHaveClass(/\bselected\b/);
});

test('좁은 화면에서도 예제와 노드 속성을 조회한다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openExample(page);
  await expect(page.locator('.react-flow__edge')).toHaveCount(6);
  const account = page
    .locator('.react-flow__node-money')
    .filter({ hasText: '공동 생활비 통장' });
  await expect(account).toBeInViewport();
  await zoomToNode(page, account);
  await selectNode(account);
  await expect(
    page.getByRole('heading', { name: '공동 생활비 통장' }),
  ).toBeVisible();
  await page.getByRole('button', { name: '속성 닫기' }).click();
  await page.getByRole('button', { name: '편집 도구 열기' }).click();
  const tools = page.getByRole('dialog', { name: '편집 도구' });
  await expect(tools.getByText('노드 7개 · 연결 6개')).toBeVisible();
  await expect(tools.getByRole('status')).toHaveText('클라우드에 저장됨');
  await page.getByRole('button', { name: '정기 적금', exact: true }).click();
  await expect(page.getByRole('heading', { name: '정기 적금' })).toBeVisible();
  await page.getByRole('button', { name: '속성 닫기' }).click();
  await expect(
    page.getByRole('complementary', { name: '속성 패널' }),
  ).toBeHidden();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
});

test('억 단위 수입 범위와 대출 상환을 월간 요약과 연결선에 반영한다', async ({
  page,
}) => {
  await openExample(page);
  await page.locator('.react-flow__edge[data-id="salary-a"]').press('Enter');
  await page.getByLabel('금액 방식').selectOption('range');
  await page.getByLabel('월 최소 금액').fill('100000000');
  await page.getByLabel('월 최대 금액').fill('200000000');
  await page.getByLabel('월 최대 금액').press('Enter');
  await expect(
    page.locator('.edge-label').filter({ hasText: '1억~2억' }),
  ).toBeVisible();
  await expect(page.locator('.metric.income')).toContainText(
    '102,400,000~202,400,000원',
  );
  const balance = page.locator('.metric.balance strong');
  const spending = page.locator('.metric.spend strong');
  const loan = page.locator('.metric.loan');
  const category = page.getByRole('combobox', { name: /^분류/ });
  await expect(loan).toHaveCount(0);
  await expect(balance).toHaveText('100,820,000~201,120,000원');

  await page.getByRole('button', { name: '정기 적금', exact: true }).click();
  await category.selectOption('loan');
  await expect(loan.locator('strong')).toHaveText('1,000,000원');
  await expect(spending).toHaveText('1,280,000~1,580,000원');
  await expect(balance).toHaveText('99,820,000~200,120,000원');

  await page.locator('.react-flow__edge[data-id="save"]').press('Enter');
  await page.getByLabel('금액 방식').selectOption('range');
  await page.getByLabel('월 최소 금액').fill('300000');
  await page.getByLabel('월 최대 금액').fill('600000');
  await page.getByLabel('월 최대 금액').press('Enter');
  await expect(loan.locator('strong')).toHaveText('300,000~600,000원');
  await expect(balance).toHaveText('100,220,000~200,820,000원');

  await page
    .locator('.edge-route')
    .getByRole('button', { name: '정기 적금', exact: true })
    .click();
  await category.selectOption('saving');
  await expect(loan).toHaveCount(0);
  await expect(spending).toHaveText('1,280,000~1,580,000원');
  await expect(balance).toHaveText('100,820,000~201,120,000원');
});

test('월 잔액은 수입과 소비 지출을 편집하면 갱신되고 0원과 음수를 표시한다', async ({
  page,
}) => {
  await openExample(page);
  const metrics = page.locator('.metrics');
  const balance = metrics.locator('.metric').filter({
    has: page.getByText('월 잔액', { exact: true }),
  });
  const value = balance.locator('strong');
  await expect(metrics.getByText('월 저축·투자', { exact: true })).toHaveCount(
    0,
  );
  await expect(value).toHaveText('4,020,000~4,320,000원');

  const edge = (id: string) =>
    page.locator(`.react-flow__edge[data-id="${id}"]`);
  const amount = page.getByLabel('월 금액 (원)', { exact: true });
  await edge('spending').press('Enter');
  await page.getByLabel('금액 방식').selectOption('fixed');
  await amount.fill('5520000');
  await amount.press('Enter');
  await expect(metrics.locator('.metric.spend strong')).toHaveText(
    '5,600,000원',
  );
  await expect(value).toHaveText('0원');

  await edge('salary-a').press('Enter');
  await amount.fill('3100000');
  await amount.press('Enter');
  await expect(metrics.locator('.metric.income strong')).toHaveText(
    '5,500,000원',
  );
  await expect(value).toHaveText('-100,000원');
});

test('고정 월 잔액에서 대출 상환액을 한 번만 차감한다', async ({ page }) => {
  await openExample(page);
  const edge = (id: string) =>
    page.locator(`.react-flow__edge[data-id="${id}"]`);
  const amount = page.getByLabel('월 금액 (원)', { exact: true });
  const income = page.locator('.metric.income strong');
  const spending = page.locator('.metric.spend strong');
  const balance = page.locator('.metric.balance strong');
  const loan = page.locator('.metric.loan');

  await edge('salary-a').press('Enter');
  await amount.fill('1600000');
  await amount.press('Enter');
  await edge('spending').press('Enter');
  await page.getByLabel('금액 방식').selectOption('fixed');
  await amount.fill('2420000');
  await amount.press('Enter');
  await edge('save').press('Enter');
  await amount.fill('500000');
  await amount.press('Enter');
  await expect(income).toHaveText('4,000,000원');
  await expect(spending).toHaveText('2,500,000원');
  await expect(loan).toHaveCount(0);
  await expect(balance).toHaveText('1,500,000원');

  await page
    .locator('.edge-route')
    .getByRole('button', { name: '정기 적금', exact: true })
    .click();
  await page.getByRole('combobox', { name: /^분류/ }).selectOption('loan');
  await expect(spending).toHaveText('2,500,000원');
  await expect(loan.locator('strong')).toHaveText('500,000원');
  await expect(balance).toHaveText('1,000,000원');
});

test('속성 패널을 열고 노드를 추가하거나 전체 보기를 해도 카드가 가려지지 않는다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openExample(page);
  const panel = page.locator('.detail-wrap');
  const metrics = page.locator('.metrics');
  const selected = page.locator('.react-flow__node-money.selected');

  async function expectVisibleCards(cards: typeof selected) {
    await expect
      .poll(async () => {
        const summary = (await metrics.boundingBox())!;
        const inspector = (await panel.boundingBox())!;
        const boxes = await Promise.all(
          (await cards.all()).map((card) => card.boundingBox()),
        );
        return (
          boxes.length > 0 &&
          boxes.every(
            (box) =>
              box &&
              box.x + box.width <= inspector.x + 1 &&
              box.y >= summary.y + summary.height - 1,
          )
        );
      })
      .toBe(true);
  }

  await addNode(page, '지출');
  await expectVisibleCards(selected);
  await addNode(page, '지출');
  await expectVisibleCards(selected);
  await page.getByRole('button', { name: '전체 보기' }).click();
  await expectVisibleCards(page.locator('.react-flow__node-money'));
});
