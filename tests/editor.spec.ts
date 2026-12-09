import { addNode } from './addNode';
import { openBlank, openExample } from './exampleFixture';
import { test, expect, type Locator } from '@playwright/test';
import { connect, point, port, selectNode } from './gestures';
import { example } from '../src/app/example';

test('계좌 아래 합계를 축약하고 마우스와 Tab으로 정확한 금액을 확인한다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openExample(page, {
    ...example,
    edges: example.edges.map((edge) => {
      if (edge.target === 'joint') return { ...edge, min: 0, max: 0 };
      if (edge.id === 'card-payment') {
        return { ...edge, min: 4_002_625, max: 5_802_625 };
      }
      return edge;
    }),
  });

  const account = page.locator('.react-flow__node-money[data-id="joint"]');
  await expect(account).toBeInViewport();
  const totals = account.locator('.node-totals');
  await expect(totals.getByText('0', { exact: true })).toBeVisible();
  await expect(totals.getByText('약 500~680만', { exact: true })).toBeVisible();
  const exactRange = '나간 합계 5,002,625원 ~ 6,802,625원';
  const exactZero = '들어온 합계 0원';
  const range = totals.getByRole('img', { name: exactRange });
  const zero = totals.getByRole('img', { name: exactZero });
  const rangeTooltip = range.getByText(exactRange, { exact: true });
  const zeroTooltip = zero.getByText(exactZero, { exact: true });
  await expect(rangeTooltip).toBeHidden();
  await range.hover();
  await expect(rangeTooltip).toBeVisible();
  await zero.hover();
  await expect(zeroTooltip).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(zeroTooltip).toBeHidden();

  const kind = account.getByRole('button', { name: '계좌 유형 수정' });
  await kind.focus();
  await page.keyboard.press('Tab');
  await expect(zero).toBeFocused();
  await expect(zeroTooltip).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(range).toBeFocused();
  await expect(rangeTooltip).toBeVisible();
  await expect(zeroTooltip).toBeHidden();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(kind).toBeFocused();

  await selectNode(account);
  const inspector = page.getByRole('complementary', { name: '속성 패널' });
  await expect(inspector.getByText('5,002,625원 ~ 6,802,625원')).toBeVisible();
});

test('빈 캔버스에서 급여 → 계좌 → 생활비를 그리고 금액·배치·삭제를 되돌린다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1536, height: 960 });
  await openBlank(page);
  await expect(page.getByRole('main', { name: '새 자금 흐름' })).toBeVisible();
  await expect(page.locator('.react-flow__node-money')).toHaveCount(0);
  await expect(page.locator('.react-flow__node-region')).toHaveCount(0);
  await expect(page.locator('.react-flow__edge')).toHaveCount(0);
  for (const [type, name] of [
    ['수입', '급여'],
    ['계좌', '공동 계좌'],
    ['지출', '생활비'],
  ]) {
    await addNode(page, type);
    await page.getByLabel('이름', { exact: true }).fill(name);
    await page.getByLabel('이름', { exact: true }).press('Enter');
  }
  const node = (name: string) =>
    page
      .locator('.react-flow__node-money')
      .filter({ has: page.getByText(name, { exact: true }) });
  const account = node('공동 계좌');
  await connect(page, node('급여'), account);
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  await connect(page, account, node('생활비'));
  await expect(page.locator('.react-flow__edge')).toHaveCount(2);
  await expect(
    page.getByRole('heading', { name: '연결선 상세' }),
  ).toBeVisible();
  const path = page.locator('.transfer-visual[data-selected] .transfer-shaft');
  const initialShape = await path.getAttribute('d');
  await page.getByLabel('금액 방식').selectOption('range');
  await page.getByLabel('월 최소 금액').fill('500000');
  await page.getByLabel('월 최대 금액').fill('800000');
  await page.getByLabel('월 최대 금액').press('Enter');
  await expect(
    page.locator('.edge-label').filter({ hasText: '50~80만' }),
  ).toBeVisible();
  await expect(path).not.toHaveAttribute('d', initialShape!);
  await page.getByRole('button', { name: '실행 취소' }).click();
  await expect(page.getByLabel('월 금액 (원)')).toHaveValue('0');
  await page.getByRole('button', { name: '다시 실행' }).click();
  await expect(page.getByLabel('월 최대 금액')).toHaveValue('800000');
  await selectNode(account);
  await expect(
    page
      .getByRole('complementary', { name: '속성 패널' })
      .getByText('500,000원 ~ 800,000원', { exact: true }),
  ).toBeVisible();
  const before = await account.evaluate((el) => el.style.transform);
  const start = await point(account);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 45, start.y + 55, { steps: 10 });
  await page.mouse.up();
  await expect
    .poll(() => account.evaluate((el) => el.style.transform))
    .not.toBe(before);
  await page.getByRole('button', { name: '실행 취소' }).click();
  await expect
    .poll(() => account.evaluate((el) => el.style.transform))
    .toBe(before);
  await page.getByRole('button', { name: '선택 삭제' }).click();
  await expect(page.locator('.react-flow__edge')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.react-flow__edge')).toHaveCount(2);
});

test('사이드바의 긴 노드 이름은 한 줄로 줄여도 전체 이름으로 선택할 수 있다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openBlank(page);
  const sidebar = page.getByRole('complementary', { name: '다이어그램 탐색' });
  const list = sidebar.locator('.side-content');
  const nameInput = page.getByLabel('이름', { exact: true });
  const names = [
    '급여',
    '매달 정기적으로 들어오는 기본 급여와 추가 수당을 구분하는 이름',
    'MonthlyIncomeWithoutSpaces'.repeat(3),
  ];
  const row = (name: string) =>
    sidebar.getByRole('button', { name, exact: true });
  const layout = (button: Locator) =>
    button.evaluate((element) => {
      const { left, width, height } = element.getBoundingClientRect();
      const adornments = Array.from(
        element.querySelectorAll(':scope > :first-child, :scope > :last-child'),
        (child) => {
          const rect = child.getBoundingClientRect();
          return { offset: rect.left - left, width: rect.width };
        },
      );
      return { width, height, adornments };
    });
  const add = async (name: string) => {
    await sidebar
      .getByRole('button', { name: '노드 추가', exact: true })
      .click();
    await sidebar
      .getByRole('group', { name: '돈의 흐름' })
      .getByRole('button', { name: '수입', exact: true })
      .click();
    await nameInput.fill(name);
    await nameInput.press('Enter');
    await expect(row(name)).toBeVisible();
  };

  await add(names[0]);
  const initialListWidth = await list.evaluate(
    (element) => element.clientWidth,
  );
  const initialRow = await layout(row(names[0]));
  for (const name of names.slice(1)) await add(name);
  expect(await list.evaluate((element) => element.clientWidth)).toBe(
    initialListWidth,
  );
  expect(await layout(row(names[0]))).toEqual(initialRow);

  for (const width of [1280, 800]) {
    await page.setViewportSize({ width, height: 800 });
    const shortRow = await layout(row(names[0]));
    for (const [index, name] of names.entries()) {
      const button = row(name);
      const label = await button.evaluate((element) => {
        const label = element.querySelector('.node-row__name') ?? element;
        const { whiteSpace, textOverflow, overflowX } = getComputedStyle(label);
        return {
          whiteSpace,
          textOverflow,
          overflowX,
          clipped: label.scrollWidth > label.clientWidth,
        };
      });
      expect(label).toEqual({
        whiteSpace: 'nowrap',
        textOverflow: 'ellipsis',
        overflowX: 'hidden',
        clipped: index > 0,
      });
      expect(await layout(button)).toEqual(shortRow);
    }
    for (const container of [list, sidebar]) {
      expect(
        await container.evaluate(
          (element) => element.scrollWidth - element.clientWidth,
        ),
      ).toBe(0);
    }

    for (const name of names) {
      await row(name).click();
      await expect(nameInput).toHaveValue(name);
    }
  }
});

test('여러 노드를 함께 이동·삭제하고 입력 중 삭제 키는 글자에만 적용한다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1536, height: 960 });
  await openExample(page);
  const a = page.locator('[data-id="income-a"]');
  const b = page.locator('[data-id="income-b"]');
  await selectNode(a);
  const name = page.getByLabel('이름', { exact: true });
  await name.fill('급여!');
  await name.press('Backspace');
  await name.press('Enter');
  await expect(a).toContainText('급여');
  await selectNode(b, { modifiers: ['Control'] });
  await expect(
    page.getByRole('heading', { name: '2개 객체 선택' }),
  ).toBeVisible();
  const position = (n: Locator) => n.evaluate((e) => e.style.transform);
  const beforeA = await position(a);
  const beforeB = await position(b);
  const start = await point(a);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 44, start.y + 65, { steps: 12 });
  await page.mouse.up();
  await expect.poll(() => position(a)).not.toBe(beforeA);
  await expect.poll(() => position(b)).not.toBe(beforeB);
  await page.keyboard.press('Control+z');
  await expect.poll(() => position(a)).toBe(beforeA);
  await expect.poll(() => position(b)).toBe(beforeB);
  await page.keyboard.press('Delete');
  await expect(page.locator('.react-flow__node-money')).toHaveCount(5);
  await expect(page.locator('.react-flow__edge')).toHaveCount(4);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.react-flow__node-money')).toHaveCount(7);
  await expect(page.locator('.react-flow__edge')).toHaveCount(6);
});

test('중복 연결을 거부하고 금융사 등록과 연결선 삭제를 각각 복구한다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1536, height: 960 });
  await openExample(page);
  const income = page.locator('[data-id="income-a"]');
  const account = page.locator('[data-id="joint"]');
  const sourcePort = await port(page, income, 'source');
  const accountPort = await port(page, account, 'target');
  const cardPort = await port(page, page.locator('[data-id="card"]'), 'target');
  await expect(accountPort).toHaveCount(1);
  await expect(await port(page, account, 'source')).toHaveCount(1);
  await expect(sourcePort).toHaveCSS('opacity', '0');
  const sourceCard = (await income.locator('.money-node > svg').boundingBox())!;
  const targetCard = (await account
    .locator('.money-node > svg')
    .boundingBox())!;
  const sourceHandle = (await sourcePort.boundingBox())!;
  const targetHandle = (await accountPort.boundingBox())!;
  expect(sourceHandle.x).toBeGreaterThanOrEqual(
    sourceCard.x + sourceCard.width - 0.5,
  );
  expect(targetHandle.x + targetHandle.width).toBeLessThanOrEqual(
    targetCard.x + 0.5,
  );
  const from = await point(sourcePort);
  const to = await point(accountPort);
  await page.mouse.move(from.x + 24, from.y);
  await expect(sourcePort).toHaveCSS('opacity', '0');
  await page.mouse.move(from.x, from.y);
  await expect(sourcePort).toHaveCSS('opacity', '1');
  await expect(accountPort).toHaveCSS('opacity', '0');
  await page.mouse.down();
  await page.mouse.move(from.x + 25, from.y, { steps: 4 });
  await expect(account).toHaveClass(/invalid-target/);
  await expect(accountPort).toHaveCSS('opacity', '0');
  await expect(cardPort).toHaveCSS('opacity', '1');
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator('.react-flow__edge')).toHaveCount(6);
  await expect(cardPort).toHaveCSS('opacity', '0');
  await income.hover();
  await sourcePort.click();
  await expect(cardPort).toHaveCSS('opacity', '1');
  await page.locator('.react-flow__pane').click({ position: { x: 10, y: 10 } });
  await expect(cardPort).toHaveCSS('opacity', '0');
  await selectNode(account);
  const bank = page.getByRole('button', { name: /^금융사 / });
  await bank.click();
  await page.getByRole('button', { name: '+ 새 금융사 등록' }).click();
  await page.getByLabel('새 금융사 이름').fill('우리 동네 은행');
  await page.getByRole('button', { name: '등록 후 적용' }).click();
  await expect(bank).toHaveText('우리 동네 은행');
  await expect(account).not.toContainText('우리 동네 은행');
  await page.getByRole('button', { name: '실행 취소' }).click();
  await expect(bank).toHaveText('카카오뱅크');
  await expect(account).not.toContainText('카카오뱅크');
  await page.locator('.react-flow__edge[data-id="salary-a"]').press('Enter');
  await page.getByLabel('월 금액 (원)').fill('-5');
  await page.getByLabel('월 금액 (원)').press('Enter');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(
    page.locator('.edge-label').filter({ hasText: '320만' }),
  ).toBeVisible();
  await page.getByRole('button', { name: '선택 삭제' }).click();
  await expect(page.locator('.react-flow__edge')).toHaveCount(5);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.react-flow__edge')).toHaveCount(6);
});

test('열린 유형 선택 버튼을 나가는 연결선보다 앞에 표시한다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openExample(page, example, { x: 80, y: 80, zoom: 0.77 });
  const node = page.locator('[data-id="income-a"]');
  const trigger = node.getByRole('button', { name: '수입 유형 수정' });
  await trigger.click();
  const choices = node.getByRole('group', { name: '카드 유형' });
  await expect(choices.getByRole('button')).toHaveCount(4);
  const edge = page.locator('.transfer-visual[data-edge-id="salary-a"]');
  await expect(edge).toBeAttached();
  // Include the painted stroke in hit testing without changing its appearance.
  await page.addStyleTag({
    content:
      '.transfer-visual[data-edge-id="salary-a"] .transfer-body { pointer-events: stroke; }',
  });
  const overlap = await choices.evaluate((panel) => {
    const path = document.querySelector(
      '.transfer-visual[data-edge-id="salary-a"] .transfer-body',
    );
    if (!path) throw new Error('급여 A의 연결선 경로가 없습니다.');
    let sharedPoints = 0;
    let coveredPoints = 0;
    for (const button of panel.querySelectorAll('button')) {
      const box = button.getBoundingClientRect();
      for (let x = Math.ceil(box.left); x < box.right; x++) {
        for (let y = Math.ceil(box.top); y < box.bottom; y++) {
          const stack = document.elementsFromPoint(x, y);
          const stroke = stack.indexOf(path);
          const control = stack.indexOf(button);
          if (stroke < 0 || control < 0) continue;
          sharedPoints++;
          if (stroke < control) coveredPoints++;
        }
      }
    }
    return { sharedPoints, coveredPoints };
  });
  expect(overlap.sharedPoints).toBeGreaterThan(0);
  expect(overlap.coveredPoints).toBe(0);
  await page.keyboard.press('Escape');
  await expect(choices).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('카드에서 이름과 유형을 편집하고 연결 제한과 실행 취소를 적용한다', async ({
  page,
}) => {
  await openExample(page);
  const node = page.locator('[data-id="joint"]');
  await selectNode(node);
  const edit = node.getByRole('button', { name: /이름 수정$/ });
  await edit.click();
  const name = node.getByRole('textbox', { name: '카드 이름' });
  await expect(name).toBeFocused();
  await name.fill('가계 통장');
  await name.press('Enter');
  await expect(node).toHaveAttribute('aria-label', '가계 통장');
  await expect(page.getByLabel('이름', { exact: true })).toHaveValue(
    '가계 통장',
  );

  await node.getByRole('button', { name: '계좌 유형 수정' }).click();
  await node.getByRole('button', { name: '수입', exact: true }).click();
  await expect(node.getByRole('alert')).toContainText('연결선');
  await node.getByRole('button', { name: '카드', exact: true }).click();
  await expect(node.locator('.lucide-credit-card')).toBeVisible();
  await expect(page.getByRole('combobox', { name: /^유형/ })).toHaveValue(
    'card',
  );
  await page.getByRole('button', { name: '실행 취소' }).click();
  await expect(node.locator('.lucide-landmark')).toBeVisible();

  await edit.click();
  await name.fill('취소할 이름');
  await name.press('Escape');
  await expect(name).toHaveCount(0);
  await expect(edit).toBeFocused();
  await expect(node).toHaveAttribute('aria-label', '가계 통장');
  await edit.click();
  await name.fill('포커스를 벗어나 저장');
  await name.press('Tab');
  await expect(node).toHaveAttribute('aria-label', '포커스를 벗어나 저장');
});

for (const width of [1280, 390]) {
  test.describe(`${width}px 노드 속성`, () => {
    const mobile = width === 390;
    test.use({ viewport: { width, height: 800 }, hasTouch: mobile });

    test('유형을 그룹으로 표시하고 지출 분류와 함께 갱신한다', async ({
      page,
    }) => {
      await openExample(page, {
        ...example,
        nodes: example.nodes.map((node) =>
          node.type === 'expense' && node.id === 'telecom'
            ? { ...node, category: 'loan' }
            : node,
        ),
        edges: example.edges.filter((edge) => edge.target !== 'living'),
      });
      const activate = (target: Locator) =>
        mobile ? target.tap() : target.click();
      const sidebar = page.getByRole('complementary', {
        name: '다이어그램 탐색',
      });
      const inspector = page.getByRole('complementary', { name: '속성 패널' });
      const kind = inspector.getByRole('combobox', { name: /^유형/ });
      const category = inspector.getByLabel('분류', { exact: true });
      const choose = async (name: string) => {
        if (mobile) {
          if (await inspector.isVisible()) await page.keyboard.press('Escape');
          await activate(page.getByRole('button', { name: '편집 도구 열기' }));
        }
        await activate(sidebar.getByRole('button', { name, exact: true }));
        await expect(kind).toBeVisible();
      };

      await choose('생활비');
      const groups = kind.locator(':scope > optgroup');
      await expect(groups).toHaveCount(2);
      await expect(groups.nth(0)).toHaveAttribute('label', '돈의 흐름');
      await expect(groups.nth(0).locator('option')).toHaveText([
        '수입',
        '지출',
        '저축/투자',
      ]);
      await expect(groups.nth(1)).toHaveAttribute('label', '계좌·결제 수단');
      await expect(groups.nth(1).locator('option')).toHaveText([
        '계좌',
        '카드',
      ]);
      await expect(kind.locator('option')).toHaveCount(5);

      const expectExpense = async (type: string, classification: string) => {
        await expect(kind).toHaveValue(type);
        await expect(category).toHaveValue(classification);
      };
      await expectExpense('expense', 'consumption');
      await kind.selectOption({ label: '저축/투자' });
      await expectExpense('saving', 'saving');
      await kind.selectOption({ label: '지출' });
      await expectExpense('expense', 'consumption');

      if (!mobile) {
        const undo = page.getByRole('button', {
          name: '실행 취소',
          exact: true,
        });
        await undo.click();
        await expectExpense('saving', 'saving');
        await undo.click();
        await expectExpense('expense', 'consumption');
      }

      await choose('정기 적금');
      await expectExpense('saving', 'saving');
      await choose('통신비');
      await expectExpense('expense', 'loan');

      await choose('공동 생활비 통장');
      await kind.selectOption({ label: '저축/투자' });
      await expect(inspector.getByRole('alert')).toHaveText(
        '이 유형과 맞지 않는 연결선을 먼저 삭제하세요.',
      );
      await expect(kind).toHaveValue('account');
      await expect(category).toHaveCount(0);

      await choose('통신비');
      await expectExpense('expense', 'loan');
    });
  });
}

for (const width of [1280, 390]) {
  test(`${width}px 상단 실행 취소·다시 실행 버튼에 앱 툴팁을 표시한다`, async ({
    page,
  }) => {
    const mobile = width === 390;
    const height = 800;
    await page.setViewportSize({ width, height });
    if (mobile) {
      // A touchscreen can be the primary input even when a mouse is attached.
      await page.addInitScript(() => {
        const matchMedia = window.matchMedia.bind(window);
        window.matchMedia = (query) =>
          matchMedia(
            query === '(hover: hover)'
              ? '(hover: none) and (hover: hover)'
              : query,
          );
      });
    }
    await openExample(page, {
      ...example,
      edges: example.edges.filter((edge) => edge.target !== 'living'),
    });
    const sidebar = page.getByRole('complementary', {
      name: '다이어그램 탐색',
    });
    const inspector = page.getByRole('complementary', { name: '속성 패널' });
    const kind = inspector.getByRole('combobox', { name: /^유형/ });
    if (mobile) {
      await page.getByRole('button', { name: '편집 도구 열기' }).click();
    }
    await sidebar.getByRole('button', { name: '생활비', exact: true }).click();
    await expect(kind).toBeVisible();
    await kind.selectOption({ label: '저축/투자' });
    await kind.selectOption({ label: '지출' });
    await kind.selectOption({ label: '저축/투자' });
    await expect(kind).toHaveValue('saving');
    if (mobile && (await inspector.isVisible())) {
      await page.keyboard.press('Escape');
      await expect(inspector).toBeHidden();
    }

    const undo = page.getByRole('button', { name: '실행 취소', exact: true });
    const redo = page.getByRole('button', { name: '다시 실행', exact: true });
    const library = page.getByRole('button', {
      name: '내 자금 흐름',
      exact: true,
    });
    await expect(undo).toBeEnabled();
    await expect(redo).toBeDisabled();
    await expect(undo).not.toHaveAttribute('title');
    await expect(redo).not.toHaveAttribute('title');
    await expect(undo).toHaveAttribute('data-tooltip', '실행 취소 (Ctrl/⌘ Z)');
    await expect(redo).toHaveAttribute(
      'data-tooltip',
      '다시 실행 (Ctrl/⌘ Shift Z)',
    );
    // Screen readers announce the shortcut that the removed title provided.
    await expect(undo).toHaveAccessibleDescription('단축키 Ctrl/⌘ Z');
    await expect(redo).toHaveAccessibleDescription('단축키 Ctrl/⌘ Shift Z');

    const tooltip = (button: Locator) =>
      button.evaluate((element) => {
        const style = getComputedStyle(element, '::after');
        const box = element.getBoundingClientRect();
        const borderBox = style.boxSizing === 'border-box';
        const tipWidth =
          parseFloat(style.width) +
          (borderBox
            ? 0
            : parseFloat(style.paddingLeft) + parseFloat(style.paddingRight));
        const tipHeight =
          parseFloat(style.height) +
          (borderBox
            ? 0
            : parseFloat(style.paddingTop) + parseFloat(style.paddingBottom));
        const left = box.left + element.clientLeft + parseFloat(style.left);
        const top = box.top + element.clientTop + parseFloat(style.top);
        return {
          content: style.content,
          visible: style.visibility === 'visible',
          left,
          right: left + tipWidth,
          top,
          bottom: top + tipHeight,
          buttonBottom: box.bottom,
        };
      });
    const undoText = '실행 취소 (Ctrl/⌘ Z)';
    const redoText = '다시 실행 (Ctrl/⌘ Shift Z)';
    const expectTooltipInView = async (button: Locator, text: string) => {
      await expect.poll(async () => (await tooltip(button)).visible).toBe(true);
      const info = await tooltip(button);
      expect(info.content).toContain(text);
      expect(info.top).toBeGreaterThanOrEqual(info.buttonBottom);
      expect(info.left).toBeGreaterThanOrEqual(0);
      expect(info.right).toBeLessThanOrEqual(width);
      expect(info.bottom).toBeLessThanOrEqual(height);
    };
    const focusBackTo = async (target: Locator) => {
      await library.focus();
      for (let step = 0; step < 4; step++) {
        if (await target.evaluate((el) => el === document.activeElement)) {
          break;
        }
        await page.keyboard.press('Shift+Tab');
      }
      await expect(target).toBeFocused();
    };
    const expectKind = async (value: string) => {
      if (mobile) {
        await page.getByRole('button', { name: '편집 도구 열기' }).click();
        await sidebar
          .getByRole('button', { name: '생활비', exact: true })
          .click();
      }
      await expect(kind).toHaveValue(value);
      if (mobile && (await inspector.isVisible())) {
        await page.keyboard.press('Escape');
        await expect(inspector).toBeHidden();
      }
    };

    await expect.poll(async () => (await tooltip(undo)).visible).toBe(false);
    await undo.hover();
    await expectTooltipInView(undo, undoText);
    await page.mouse.move(0, height - 1);
    await expect.poll(async () => (await tooltip(undo)).visible).toBe(false);

    await focusBackTo(undo);
    await expectTooltipInView(undo, undoText);
    await page.keyboard.press('Enter');
    await expect(redo).toBeEnabled();
    await expectKind('expense');

    await focusBackTo(redo);
    await expectTooltipInView(redo, redoText);
    await page.keyboard.press('Enter');
    await expect(undo).toBeEnabled();
    await expectKind('saving');

    await page.mouse.move(0, height - 1);
    await undo.hover();
    await expectTooltipInView(undo, undoText);
    await undo.click();
    await expect(redo).toBeEnabled();
    await expectKind('expense');
    await redo.hover();
    await expectTooltipInView(redo, redoText);

    await expect(undo).toBeEnabled();
    await page.mouse.move(0, height - 1);
    await focusBackTo(redo);
    await expectTooltipInView(redo, redoText);
    await undo.hover();
    await expectTooltipInView(undo, undoText);
    await expect(redo).toBeFocused();
    await expect.poll(async () => (await tooltip(redo)).visible).toBe(false);
    await page.mouse.move(0, height - 1);
    await expectTooltipInView(redo, redoText);

    // The button used last wins: a keyboard move shows the newly focused
    // tooltip even while the pointer still rests on the other button.
    await undo.hover();
    await expectTooltipInView(undo, undoText);
    await focusBackTo(redo);
    await expectTooltipInView(redo, redoText);
    await expect.poll(async () => (await tooltip(undo)).visible).toBe(false);
    await page.mouse.move(0, height - 1);
    await expectTooltipInView(redo, redoText);
    await expect.poll(async () => (await tooltip(undo)).visible).toBe(false);

    // When keyboard focus leaves the history buttons, the tooltip of the
    // button still under the pointer stays without moving the pointer again.
    await undo.hover();
    await expectTooltipInView(undo, undoText);
    await focusBackTo(redo);
    await expectTooltipInView(redo, redoText);
    await page.keyboard.press('Tab');
    await expect(redo).not.toBeFocused();
    await expectTooltipInView(undo, undoText);
    await expect.poll(async () => (await tooltip(redo)).visible).toBe(false);

    // Shortcuts can disable and enable the hovered button without any pointer
    // movement; the tooltip follows the button's state under the pointer.
    await page.mouse.move(0, height - 1);
    await undo.hover();
    await expectTooltipInView(undo, undoText);
    for (let step = 0; step < 4 && (await undo.isEnabled()); step++) {
      await page.keyboard.press('ControlOrMeta+z');
    }
    await expect(undo).toBeDisabled();
    await expect.poll(async () => (await tooltip(undo)).visible).toBe(false);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(undo).toBeEnabled();
    await expectTooltipInView(undo, undoText);
  });
}

test('긴 카드 이름은 240px 안에서 줄이고 전체 이름은 편집에 유지한다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openExample(page);
  const card = (id: string) =>
    page.locator(`.react-flow__node-money[data-id="${id}"]`);
  const artwork = (node: Locator) => node.locator('.money-node > svg');
  const width = (node: Locator) =>
    artwork(node).evaluate(
      (element) => (element as SVGSVGElement).width.baseVal.value,
    );
  const short = card('income-b');
  const shortWidth = await width(short);
  const sidebar = page.getByRole('complementary', { name: '다이어그램 탐색' });
  const inspector = page.getByRole('complementary', { name: '속성 패널' });

  for (const [id, fullName] of [
    [
      'income-a',
      '매달 정기적으로 들어오는 기본 급여와 각종 수당을 모두 합친 금액',
    ],
    ['joint', 'KoreaInternationalSavingsBankJointAccount'],
  ]) {
    const node = card(id);
    await selectNode(node);
    await node.getByRole('button', { name: /이름 수정$/ }).click();
    const input = node.getByRole('textbox', { name: '카드 이름' });
    await input.fill(fullName);
    await input.press('Enter');

    const edit = node.getByRole('button', {
      name: fullName + ' 이름 수정',
      exact: true,
    });
    await expect(edit).toHaveAttribute('title', fullName);
    await expect.poll(() => width(node)).toBeLessThanOrEqual(240);
    await expect(artwork(node).locator(':scope > text')).toHaveText(/…$/);
    await expect(
      sidebar.getByRole('button', { name: fullName, exact: true }),
    ).toBeVisible();
    await expect(inspector.getByLabel('이름', { exact: true })).toHaveValue(
      fullName,
    );
    await edit.click();
    await expect(input).toHaveValue(fullName);
    await input.press('Escape');
  }

  expect(await width(short)).toBe(shortWidth);
  await expect(artwork(short).locator(':scope > text')).toHaveText('급여 B');
});

test('자동 정렬은 흐름 방향과 그룹 소속을 유지하고 한 번에 되돌릴 수 있다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1536, height: 960 });
  await openExample(page);
  const income = page.locator('[data-id="income-a"]');
  const partner = page.locator('[data-id="income-b"]');
  const account = page.locator('[data-id="joint"]');
  const card = page.locator('[data-id="card"]');
  const savings = page.locator('[data-id="savings"]');
  const group = page.locator('[data-id="group:joint-area"]');
  const transforms = () =>
    Promise.all(
      [income, partner, account, card, savings, group].map((node) =>
        node.evaluate((element) =>
          new DOMMatrixReadOnly(getComputedStyle(element).transform).toJSON(),
        ),
      ),
    );
  await expect(group).toBeVisible();
  const zoom = page.getByLabel('확대 비율');
  const initialZoom = await zoom.innerText();
  await page.getByRole('button', { name: '축소' }).click();
  await expect(zoom).not.toHaveText(initialZoom);
  const zoomBeforeArrange = await zoom.innerText();
  const before = await transforms();
  const arrange = page.getByRole('button', { name: '자동 정렬' });
  await arrange.click();
  await expect.poll(transforms).not.toEqual(before);
  await expect(zoom).toHaveText(zoomBeforeArrange);
  const [left, second, middle, right, saving, region] = await transforms();
  expect(left.e).toBe(second.e);
  expect(left.f).not.toBe(second.f);
  expect(right.e).toBe(saving.e);
  expect(right.f).toBeLessThan(saving.f);
  expect(left.e).toBeLessThan(middle.e);
  expect(middle.e).toBeLessThan(right.e);
  expect(middle.e).toBeGreaterThan(region.e);
  await expect(page.locator('.react-flow__edge')).toHaveCount(6);
  await selectNode(account);
  await expect(
    page.locator('.property').filter({ hasText: '소속 그룹' }),
  ).toContainText('공동 자금');
  await page.getByRole('button', { name: '실행 취소' }).click();
  await expect.poll(transforms).toEqual(before);
});

test('선택 노드를 복사하면 내부 연결과 함께 붙여넣고 한 번에 되돌린다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1536, height: 960 });
  await openExample(page);
  const income = page.locator('[data-id="income-a"]');
  const account = page.locator('[data-id="joint"]');
  const nodes = page.locator('.react-flow__node-money');
  const edges = page.locator('.react-flow__edge');
  const paste = page.getByRole('button', { name: '노드 붙여넣기' });
  await expect(paste).toBeDisabled();
  await selectNode(income);
  await selectNode(account, { modifiers: ['Control'] });
  await page.keyboard.press('Control+c');
  await expect(paste).toBeEnabled();
  await page.keyboard.press('Control+v');
  await expect(nodes).toHaveCount(9);
  await expect(edges).toHaveCount(7);
  await expect(nodes.filter({ hasText: '급여 A' })).toHaveCount(2);
  await expect(page.locator('.react-flow__node-money.selected')).toHaveCount(2);
  await page.getByRole('button', { name: '실행 취소' }).click();
  await expect(nodes).toHaveCount(7);
  await expect(edges).toHaveCount(6);

  await selectNode(income);
  const name = page.getByLabel('이름', { exact: true });
  await name.focus();
  await name.press('Control+v');
  await expect(nodes).toHaveCount(7);
  await page.getByRole('button', { name: '선택 노드 복사' }).click();
  await page.getByRole('button', { name: '새로 만들기' }).click();
  await paste.click();
  await expect(nodes).toHaveCount(1);
  await expect(nodes.first()).toContainText('급여 A');
  await expect(edges).toHaveCount(0);
});
