import { openExample } from './exampleFixture';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { connect, point, port, selectNode } from './gestures';
import { example } from '../src/app/example';

async function openDragExample(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  const nodes = (['income', 'account', 'expense', 'card'] as const).map(
    (type, i) => ({
      ...example.nodes.find((node) => node.type === type)!,
      name: ['수입', '계좌', '지출', '카드'][i],
      groupId: undefined,
      position: { x: [0, 200, 100, 300][i], y: [0, 0, 180, 180][i] },
    }),
  );
  await openExample(page, { ...example, nodes, edges: [], groups: [] });
  await page.getByRole('button', { name: '100% 배율로 설정' }).click();
  await page.getByRole('button', { name: '전체 보기' }).click();
  await expect(page.getByLabel('확대 비율')).toHaveText('100%');
  return nodes.map(({ id }) => page.locator(`[data-id="${id}"] .money-node`));
}

async function bodyPoint(card: Locator) {
  await expect(card).toBeVisible();
  const box = (await card.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + 2 };
}

const hoverRing = 'rgba(33, 53, 100, 0.25) 0px 0px 0px 2px';
const dragRing = 'rgba(33, 53, 100, 0.7) 0px 0px 0px 3px';

test('노드 본체의 호버 표시가 이탈하면 사라지고 포트는 연결 커서를 유지한다', async ({
  page,
}) => {
  const [income, account] = await openDragExample(page);
  const start = await bodyPoint(income);
  const before = await income.boundingBox();
  await page.mouse.move(start.x, start.y);
  await expect(income).toHaveCSS('box-shadow', hoverRing);
  await expect(income).toHaveCSS('cursor', 'grab');
  expect(await income.boundingBox()).toEqual(before);

  await selectNode(income.locator('..'));
  await expect(income).toHaveClass(/\bactive\b/);
  const source = await port(page, income.locator('..'), 'source');
  const from = await point(source);
  await page.mouse.move(from.x, from.y);
  await expect(source).toHaveCSS('cursor', 'crosshair');
  await expect(income).toHaveCSS('box-shadow', 'none');
  await expect(income).toHaveCSS('outline-width', '3px');
  await expect(income).toHaveCSS('outline-offset', '4px');
  await connect(page, income.locator('..'), account.locator('..'));
  await expect(page.locator('.react-flow__edge-path')).toHaveCount(1);
});

test('왼쪽 도착 포트는 호버에서만 옅게 보이고 연결 중에는 유효한 포트만 강조한다', async ({
  page,
}) => {
  const [income, account, expense, card] = await openDragExample(page);
  const source = await port(page, income.locator('..'), 'source');
  const undoableEdges = page.locator('.react-flow__edge');
  const previewOpacity = '0.35';

  const incomeBody = await bodyPoint(income);
  await page.mouse.move(incomeBody.x, incomeBody.y);
  await expect(await port(page, income.locator('..'), 'target')).toHaveCount(0);
  await expect(source).toHaveCSS('opacity', '1');

  const targets = await Promise.all(
    [account, expense, card].map((node) =>
      port(page, node.locator('..'), 'target'),
    ),
  );
  for (const [index, node] of [account, expense, card].entries()) {
    const target = targets[index];
    const body = await bodyPoint(node);
    await page.mouse.move(body.x, body.y);
    await expect(target).toHaveCSS('opacity', previewOpacity);
    await expect(target).toHaveCSS('pointer-events', 'none');
    const handle = await point(target);
    expect(
      await target.evaluate(
        (el, p) => document.elementFromPoint(p.x, p.y) === el,
        handle,
      ),
    ).toBe(false);
    await page.mouse.move(handle.x, handle.y);
    await expect(target).toHaveCSS('opacity', '0');
  }

  const startConnection = async () => {
    const from = await point(source);
    await page.mouse.move(from.x, from.y);
    await expect(source).toHaveCSS('cursor', 'crosshair');
    await page.mouse.down();
  };
  await startConnection();
  const to = await point(targets[0]);
  await page.mouse.move(to.x, to.y, { steps: 15 });
  for (const target of targets) {
    await expect(target).toHaveCSS('opacity', '1');
    await expect(target).toHaveCSS('pointer-events', 'auto');
  }
  await page.mouse.up();
  await expect(undoableEdges).toHaveCount(1);
  await page.mouse.move(2, 2);
  for (const target of targets) await expect(target).toHaveCSS('opacity', '0');
  let accountBody = await bodyPoint(account);
  await page.mouse.move(accountBody.x, accountBody.y);
  await expect(targets[0]).toHaveCSS('opacity', previewOpacity);

  // The same connection is now invalid. Release over the account to cancel.
  await startConnection();
  accountBody = await bodyPoint(account);
  await page.mouse.move(accountBody.x, accountBody.y, { steps: 15 });
  await expect(targets[0]).toHaveCSS('opacity', '0');
  await expect(targets[0]).toHaveCSS('pointer-events', 'none');
  await expect(targets[1]).toHaveCSS('opacity', '1');
  await page.mouse.up();
  await expect(undoableEdges).toHaveCount(1);
  await expect(targets[0]).toHaveCSS('opacity', previewOpacity);
  await expect(targets[0]).toHaveCSS('pointer-events', 'none');
  await expect(targets[1]).toHaveCSS('opacity', '0');
});

test('단일 노드 드래그 중 움직이는 카드만 강조하고 놓기와 취소 시 해제한다', async ({
  page,
}) => {
  const cards = await openDragExample(page);
  const [income, account, expense] = cards;
  for (const cancel of [false, true]) {
    const start = await bodyPoint(income);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await expect(income).not.toHaveCSS('box-shadow', dragRing);
    // Measure movement after React Flow's drag threshold has been crossed.
    const activation = { x: start.x + 12, y: start.y + 12 };
    await page.mouse.move(activation.x, activation.y, { steps: 3 });
    await expect(income).toHaveCSS('box-shadow', dragRing);
    const activeStart = await bodyPoint(income);
    const end = { x: start.x + 48, y: start.y + 26 };
    await page.mouse.move(end.x, end.y, { steps: 8 });
    await expect
      .poll(async () => (await bodyPoint(income)).x - activeStart.x)
      .toBeCloseTo(end.x - activation.x, 0);
    await expect(income).toHaveCSS('box-shadow', dragRing);
    await expect(income).toHaveCSS('cursor', 'grabbing');
    await expect(account).toHaveCSS('box-shadow', 'none');
    await expect(expense).toHaveCSS('box-shadow', 'none');

    if (cancel) {
      await page.locator('.react-flow').dispatchEvent('pointercancel');
      await expect(income).not.toHaveCSS('box-shadow', dragRing);
    }
    await page.mouse.up();
    await expect(income).not.toHaveCSS('box-shadow', dragRing);
    await page.mouse.move(2, 2);
    await expect(income).toHaveCSS('box-shadow', 'none');
  }
});

test('Ctrl/⌘로 선택한 두 노드만 함께 이동하며 강조된다', async ({ page }) => {
  const [income, account, expense] = await openDragExample(page);
  await selectNode(income.locator('..'));
  await selectNode(account.locator('..'), { modifiers: ['ControlOrMeta'] });
  await page.mouse.move(2, 2);
  for (const card of [income, account]) {
    await expect(card).toHaveClass(/\bactive\b/);
    await expect(card).toHaveCSS('outline-width', '3px');
  }
  const start = await bodyPoint(income);
  const expenseStart = await expense.boundingBox();
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  const activation = { x: start.x + 12, y: start.y + 12 };
  await page.mouse.move(activation.x, activation.y, { steps: 3 });
  await expect(income).toHaveCSS('box-shadow', dragRing);
  const movingCards = [income, account];
  const activeStarts = await Promise.all(movingCards.map(bodyPoint));
  const end = { x: start.x + 55, y: start.y + 55 };
  await page.mouse.move(end.x, end.y, { steps: 10 });
  for (const [index, card] of movingCards.entries()) {
    await expect
      .poll(async () => (await bodyPoint(card)).x - activeStarts[index].x)
      .toBeCloseTo(end.x - activation.x, 0);
    await expect(card).toHaveCSS('box-shadow', dragRing);
    await expect(card).toHaveCSS('cursor', 'grabbing');
  }
  expect(await expense.boundingBox()).toEqual(expenseStart);
  await expect(expense).toHaveCSS('box-shadow', 'none');
  await page.mouse.up();
  await page.mouse.move(2, 2);
  for (const card of [income, account]) {
    await expect(card).toHaveCSS('box-shadow', 'none');
    await expect(card).toHaveCSS('outline-width', '3px');
  }
});

test('빈 캔버스 패닝이 노드 본체를 가로지를 때 커서만 바뀐다', async ({
  page,
}) => {
  const cards = await openDragExample(page);
  const [income] = cards;
  const start = await bodyPoint(income);
  const blank = { x: start.x, y: start.y + 100 };
  await page.mouse.move(blank.x, blank.y);
  await page.mouse.down();
  await page.mouse.move(blank.x, blank.y + 12);
  const crossing = await bodyPoint(income);
  // Sample the card under the pointer before the ensuing mousemove pans it.
  const feedback = await income.evaluateHandle((card) => {
    const sample = { hit: false, shadow: '', cursor: '' };
    window.addEventListener(
      'pointermove',
      (event) => {
        sample.hit =
          event.target instanceof Node && card.contains(event.target);
        sample.shadow = getComputedStyle(card).boxShadow;
        sample.cursor = getComputedStyle(card).cursor;
      },
      { capture: true, once: true },
    );
    return sample;
  });
  await page.mouse.move(crossing.x, crossing.y);
  expect(await feedback.jsonValue()).toEqual({
    hit: true,
    shadow: 'none',
    cursor: 'grabbing',
  });
  await feedback.dispose();
  for (const card of cards) await expect(card).toHaveCSS('box-shadow', 'none');
  expect((await bodyPoint(income)).y - start.y).toBeCloseTo(-88, 0);
  await page.mouse.up();
  const end = await bodyPoint(income);
  await page.mouse.move(end.x, end.y);
  await expect(income).toHaveCSS('cursor', 'grab');
  await expect(income).toHaveCSS('box-shadow', hoverRing);
});

async function openGroupDragExample(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  const base = example.groups[0];
  const account = {
    ...example.nodes.find((node) => node.type === 'account')!,
    name: '계좌',
    groupId: 'child',
    position: { x: 160, y: 140 },
  };
  await openExample(page, {
    ...example,
    nodes: [account],
    edges: [],
    groups: [
      {
        ...base,
        id: 'parent',
        parentId: undefined,
        name: '부모 그룹',
        position: { x: 0, y: 0 },
        width: 420,
        height: 295,
      },
      {
        ...base,
        id: 'child',
        parentId: 'parent',
        name: '하위 그룹',
        position: { x: 120, y: 76 },
        width: 240,
        height: 178,
      },
      {
        ...base,
        id: 'separate',
        parentId: undefined,
        name: '별도 그룹',
        position: { x: 480, y: 32 },
        width: 140,
        height: 100,
      },
    ],
  });
  await page.getByRole('button', { name: '100% 배율로 설정' }).click();
  await page.getByRole('button', { name: '전체 보기' }).click();
  await expect(page.getByLabel('확대 비율')).toHaveText('100%');
  const region = (id: string) =>
    page.locator(`[data-id="group:${id}"] .group-region`);
  return {
    parent: region('parent'),
    child: region('child'),
    separate: region('separate'),
    account: page.locator(`[data-id="${account.id}"] .money-node`),
  };
}

const groupHoverRing = `${hoverRing} inset`;
const groupDragRing = `${dragRing} inset`;

async function emptyGroupPoint(region: Locator) {
  await expect(region).toBeVisible();
  const box = (await region.boundingBox())!;
  return { x: box.x + 28, y: box.y + box.height - 24 };
}

test('노드와 그룹의 선택·키보드 포커스 외곽선은 호버에서 한 겹으로 두꺼워진다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const nodes = (['income', 'account'] as const).map((type, index) => ({
    ...example.nodes.find((item) => item.type === type)!,
    groupId: undefined,
    position: { x: 0, y: index * 100 },
  }));
  const group = {
    ...example.groups[0],
    parentId: undefined,
    position: { x: 240, y: 0 },
    width: 240,
    height: 180,
  };
  await openExample(page, {
    ...example,
    nodes,
    groups: [group],
    edges: [],
  });
  await page.getByRole('button', { name: '100% 배율로 설정' }).click();
  await page.getByRole('button', { name: '전체 보기' }).click();
  await expect(page.getByLabel('확대 비율')).toHaveText('100%');

  const cards = nodes.map(({ id }) =>
    page.locator(`[data-id="${id}"] .money-node`),
  );
  const region = page.locator(`[data-id="group:${group.id}"] .group-region`);
  for (const surface of [...cards, region]) {
    const isGroup = surface === region;
    const dragPoint = isGroup ? emptyGroupPoint : bodyPoint;
    const movingRing = isGroup ? groupDragRing : dragRing;
    const selectionWidth = isGroup ? 2 : 3;
    const selectionOffset = isGroup ? 2 : 4;
    const wrapper = surface.locator('..');
    const focusWithTab = async () => {
      for (let i = 0; i < 60; i++) {
        await page.keyboard.press('Tab');
        if (
          await wrapper.evaluate((element) => element.matches(':focus-visible'))
        )
          break;
      }
      await expect(wrapper).toBeFocused();
    };
    const expectOutline = async (width: number, offset: number) => {
      await expect(surface).toHaveCSS('box-shadow', 'none');
      await expect(surface).toHaveCSS('outline-style', 'solid');
      await expect(surface).toHaveCSS('outline-width', `${width}px`);
      await expect(surface).toHaveCSS('outline-offset', `${offset}px`);
    };

    await page.mouse.move(2, 2);
    await focusWithTab();
    await expectOutline(3, 4);
    const hover = await dragPoint(surface);
    await page.mouse.move(hover.x, hover.y);
    await expect(surface).toHaveCSS('cursor', 'grab');
    await expectOutline(5, 2);
    await expect(surface).toHaveCSS('outline-color', 'rgb(33, 53, 100)');
    await expect(wrapper).toBeFocused();
    await page.mouse.move(2, 2);
    await expectOutline(3, 4);

    if (isGroup) await region.locator('.group-name-trigger').click();
    else await selectNode(wrapper);
    await expect(surface).toHaveClass(/\bactive\b/);
    await page.mouse.move(2, 2);
    await expectOutline(selectionWidth, selectionOffset);
    await page.mouse.move(hover.x, hover.y);
    await expect(surface).toHaveCSS('cursor', 'grab');
    await expectOutline(selectionWidth + 2, selectionOffset - 2);
    await page.mouse.move(2, 2);
    await expectOutline(selectionWidth, selectionOffset);

    if (isGroup) {
      const corner = region.locator('.group-resize-corner.bottom.right');
      await corner.hover();
      await expect(corner).toHaveCSS('cursor', 'nwse-resize');
      await expectOutline(selectionWidth, selectionOffset);
    }

    for (const cancel of [false, true]) {
      const start = await dragPoint(surface);
      await page.mouse.move(start.x, start.y);
      await expectOutline(selectionWidth + 2, selectionOffset - 2);
      await page.mouse.down();
      await expect(surface).not.toHaveCSS('box-shadow', movingRing);
      await page.mouse.move(start.x + 42, start.y + 20, { steps: 8 });
      await expect(surface).toHaveCSS('box-shadow', movingRing);
      await expect(surface).toHaveCSS('outline-style', 'none');
      await expect(surface).toHaveCSS('cursor', 'grabbing');

      if (cancel) {
        await page.locator('.react-flow').dispatchEvent('pointercancel');
        await expect(surface).toHaveCSS('box-shadow', 'none');
        await expect(surface).toHaveCSS('outline-style', 'solid');
      }
      await page.mouse.up();
      await page.mouse.move(2, 2);
      await expectOutline(selectionWidth, selectionOffset);
    }

    await focusWithTab();
    await expect(surface).toHaveCSS('outline-color', 'rgb(33, 53, 100)');
    await expectOutline(3, 4);
  }
});

test('그룹 제목과 빈 공간에서 포인터가 가리키는 그룹만 강조한다', async ({
  page,
}) => {
  const { parent, child, separate, account } = await openGroupDragExample(page);
  for (const [region, other] of [
    [parent, child],
    [child, parent],
  ]) {
    const title = region.locator('.group-name-trigger');
    for (const at of [await point(title), await emptyGroupPoint(region)]) {
      await page.mouse.move(at.x, at.y);
      await expect(region).toHaveCSS('box-shadow', groupHoverRing);
      await expect(region).toHaveCSS('cursor', 'grab');
      await expect(other).toHaveCSS('box-shadow', 'none');
      await expect(separate).toHaveCSS('box-shadow', 'none');
    }
  }
  const card = await bodyPoint(account);
  await page.mouse.move(card.x, card.y);
  await expect(account).toHaveCSS('box-shadow', hoverRing);
  await expect(child).toHaveCSS('box-shadow', 'none');
  await expect(parent).toHaveCSS('box-shadow', 'none');
  await page.mouse.move(2, 2);
  await expect(account).toHaveCSS('box-shadow', 'none');
});

for (const [target, moving, label] of [
  ['parent', ['parent', 'child', 'account'], '부모 그룹'],
  ['child', ['child', 'account'], '하위 그룹'],
  ['account', ['account'], '내부 계좌'],
] as const) {
  test(`${label} 이동 중 실제로 움직이는 요소만 강조한다`, async ({ page }) => {
    const items = await openGroupDragExample(page);
    const start =
      target === 'account'
        ? await bodyPoint(items.account)
        : target === 'parent'
          ? await point(items.parent.locator('.group-name-trigger'))
          : await emptyGroupPoint(items.child);
    const entries = Object.entries(items) as [keyof typeof items, Locator][];
    const before = await Promise.all(
      entries.map(([, item]) => item.boundingBox()),
    );
    const movingIds = new Set<keyof typeof items>(moving);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 42, start.y + 20, { steps: 8 });

    for (const [index, [id, item]] of entries.entries()) {
      if (movingIds.has(id)) {
        await expect(item).toHaveCSS(
          'box-shadow',
          id === 'account' ? dragRing : groupDragRing,
        );
        await expect(item).toHaveCSS('cursor', 'grabbing');
        expect(
          (await item.boundingBox())!.x - before[index]!.x,
        ).toBeGreaterThan(20);
      } else {
        await expect(item).toHaveCSS('box-shadow', 'none');
        expect(await item.boundingBox()).toEqual(before[index]);
      }
    }

    if (target === 'parent') {
      // Sample the pointer after it leaves the group but before the group follows.
      const box = (await items.parent.boundingBox())!;
      const sample = await items.parent.evaluateHandle((region) => {
        const feedback = { outside: false, shadow: '', cursor: '' };
        window.addEventListener(
          'pointermove',
          (event) => {
            const hit = event.target;
            feedback.outside = hit instanceof Element && !region.contains(hit);
            feedback.shadow = getComputedStyle(region).boxShadow;
            if (hit instanceof Element)
              feedback.cursor = getComputedStyle(hit).cursor;
          },
          { capture: true, once: true },
        );
        return feedback;
      });
      await page.mouse.move(box.x - 15, start.y + 20);
      expect(await sample.jsonValue()).toEqual({
        outside: true,
        shadow: groupDragRing,
        cursor: 'grabbing',
      });
      await sample.dispose();
      await expect(items.parent).toHaveCSS('box-shadow', groupDragRing);
    }
    if (target === 'child') {
      await page.locator('.react-flow').dispatchEvent('pointercancel');
      await page.mouse.move(start.x + 48, start.y + 22);
      await expect(items.child).not.toHaveCSS('box-shadow', groupDragRing);
      await expect(items.account).not.toHaveCSS('box-shadow', dragRing);
    }
    await page.mouse.up();
    for (const [id, item] of entries) {
      await expect(item).not.toHaveCSS(
        'box-shadow',
        id === 'account' ? dragRing : groupDragRing,
      );
    }
    await page.mouse.move(2, 2);
    for (const [, item] of entries) {
      await expect(item).toHaveCSS('box-shadow', 'none');
    }
  });
}

test('빈 캔버스 패닝이 그룹을 가로지를 때 강조 없이 커서만 바뀐다', async ({
  page,
}) => {
  const items = await openGroupDragExample(page);
  const start = await emptyGroupPoint(items.parent);
  const blank = { x: start.x, y: start.y + 72 };
  await page.mouse.move(blank.x, blank.y);
  await page.mouse.down();
  await page.mouse.move(blank.x, blank.y + 12);
  await expect
    .poll(async () => (await emptyGroupPoint(items.parent)).y - start.y)
    .toBeCloseTo(12, 0);
  const crossing = await emptyGroupPoint(items.parent);
  const sample = await items.parent.evaluateHandle((region) => {
    const feedback = { hit: false, shadow: '', cursor: '' };
    window.addEventListener(
      'pointermove',
      (event) => {
        feedback.hit = event.target === region;
        feedback.shadow = getComputedStyle(region).boxShadow;
        feedback.cursor = getComputedStyle(region).cursor;
      },
      { capture: true, once: true },
    );
    return feedback;
  });
  await page.mouse.move(crossing.x, crossing.y);
  expect(await sample.jsonValue()).toEqual({
    hit: true,
    shadow: 'none',
    cursor: 'grabbing',
  });
  await sample.dispose();
  for (const item of Object.values(items)) {
    await expect(item).toHaveCSS('box-shadow', 'none');
  }
  await expect
    .poll(async () => (await emptyGroupPoint(items.parent)).y - start.y)
    .toBeCloseTo(crossing.y - blank.y, 0);
  await page.mouse.up();
  const end = await emptyGroupPoint(items.parent);
  await page.mouse.move(end.x, end.y);
  await expect(items.parent).toHaveCSS('cursor', 'grab');
  await expect(items.parent).toHaveCSS('box-shadow', groupHoverRing);
});

for (const { name, id, handle } of [
  { name: '노드를', id: 'income-a', handle: '.money-node' },
  { name: '그룹을', id: 'group:personal-a', handle: '.group-title' },
]) {
  test(`${name} 드래그하고 놓을 때 연결선이 유지된다`, async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await openExample(page);
    const node = page.locator(`[data-id="${id}"]`);
    const canvas = page.locator('.react-flow');
    const paths = canvas.locator('.react-flow__edge-path');
    await expect(paths).toHaveCount(6);
    const start = await point(node.locator(handle));
    const before = await node.boundingBox();
    const path = paths.first();
    const initialPath = await path.getAttribute('d');

    // A final count misses paths that disappear and return after remeasurement.
    const observePaths = () =>
      canvas.evaluateHandle((element) => {
        const counts: number[] = [];
        const observer = new MutationObserver(() => {
          counts.push(
            element.querySelectorAll('.react-flow__edge-path').length,
          );
        });
        observer.observe(element, { childList: true, subtree: true });
        return { counts, observer };
      });

    await page.mouse.move(start.x, start.y);
    const during = await observePaths();
    await page.mouse.down();
    await page.mouse.move(start.x + 60, start.y + 25, { steps: 10 });
    const moved = await node.boundingBox();
    const movingCounts = await during.evaluate(({ counts, observer }) => {
      observer.disconnect();
      return counts;
    });

    const drop = await observePaths();
    await page.mouse.up();
    await expect(paths).toHaveCount(6);
    await expect(path).not.toHaveAttribute('d', initialPath!);
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    const dropped = await node.boundingBox();
    const dropCounts = await drop.evaluate(({ counts, observer }) => {
      observer.disconnect();
      return counts;
    });

    expect(moved!.x - before!.x).toBeGreaterThan(45);
    expect(dropped!.x).toBeCloseTo(moved!.x, 0);
    expect(dropped!.y).toBeCloseTo(moved!.y, 0);
    expect(
      movingCounts.every((count) => count === 6),
      '드래그 중 연결선 개수',
    ).toBe(true);
    expect(
      dropCounts.every((count) => count === 6),
      '드롭 시 연결선 개수',
    ).toBe(true);
  });
}
