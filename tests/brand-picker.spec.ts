import { expect, test } from '@playwright/test';
import { example } from '../src/app/example';
import { chooseSavedFlow, openExample } from './exampleFixture';
import { selectNode, zoomToNode } from './gestures';

for (const width of [1280, 390]) {
  test.describe(`금융사 선택 (${width}px)`, () => {
    test.use({ hasTouch: width === 390 });

    test('검색만으로는 저장하지 않고 항목을 명시적으로 선택할 때 적용한다', async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: width === 390 ? 600 : 800 });
      await openExample(page, {
        ...example,
        nodes: example.nodes.map((node) =>
          node.id === 'joint' ? { ...node, institutionId: 'kb' } : node,
        ),
      });
      const account = page.locator('.react-flow__node-money[data-id="joint"]');
      if (width === 390) await zoomToNode(page, account);
      await selectNode(account);
      const panel =
        width === 390
          ? page.getByRole('dialog', { name: '선택한 객체 속성' })
          : page.getByRole('complementary', { name: '속성 패널' });
      const search = panel.getByPlaceholder('금융사 이름 검색');
      const trigger = panel.getByRole('button', { name: /^금융사 / });
      const nodeName = panel.getByLabel('이름', { exact: true });

      // Exercise the same exact-name gesture with the previous datalist, too.
      const field = panel.locator('.brand-trigger, input[list="institutions"]');
      const usesButton = await field.evaluate(
        (element) => element instanceof HTMLButtonElement,
      );
      if (usesButton) await trigger.click();
      await search.fill('카카오뱅크');
      await search.press('Enter');
      await nodeName.focus();
      await expect
        .poll(() =>
          field.evaluate((element) =>
            element instanceof HTMLInputElement
              ? element.value
              : element.textContent?.trim(),
          ),
        )
        .toBe('KB국민은행');
      await expect(search).toBeHidden();

      await trigger.click();
      const list = panel.getByRole('listbox', { name: '금융사 목록' });
      await expect(
        list.getByRole('option', { name: 'KB국민은행' }),
      ).toHaveAttribute('aria-selected', 'true');
      if (width === 390) {
        await expect(list).toBeInViewport({ ratio: 0.99 });
        await expect(
          panel.getByRole('button', { name: '+ 새 금융사 등록' }),
        ).toBeInViewport({ ratio: 0.99 });
        expect(
          await list.evaluate((element) => {
            element.scrollTop = element.scrollHeight;
            return element.scrollTop;
          }),
        ).toBeGreaterThan(0);
      }
      await search.fill('카카오');
      const kakao = list.getByRole('option', { name: '카카오뱅크' });
      await expect(kakao).toBeInViewport();
      await search.press('Escape');
      await expect(list).toBeHidden();
      await expect(trigger).toBeFocused();
      await expect(trigger).toHaveText('KB국민은행');

      await trigger.click();
      await search.fill('카카오');
      if (width === 390) await kakao.tap();
      else await kakao.click();
      await expect(trigger).toHaveText('카카오뱅크');
      await expect(list).toBeHidden();

      await trigger.press('Space');
      await expect(search).toBeFocused();
      await search.fill('KB국민');
      await search.press('ArrowDown');
      await search.dispatchEvent('keydown', {
        key: 'Enter',
        isComposing: true,
      });
      await expect(trigger).toHaveText('카카오뱅크');
      await expect(list).toBeVisible();
      await search.press('Enter');
      await expect(trigger).toHaveText('KB국민은행');

      const register = panel.getByRole('button', { name: '+ 새 금융사 등록' });
      const customName = panel.getByLabel('새 금융사 이름');
      await trigger.click();
      await search.fill('우리 동네 은행');
      await expect(panel.getByRole('status')).toHaveText(
        '검색 결과가 없습니다.',
      );
      await search.press('Tab');
      await expect(register).toBeFocused();
      await register.press('Enter');
      await customName.fill('취소할 은행');
      await panel.getByRole('button', { name: '등록 취소' }).click();
      await expect(trigger).toHaveText('KB국민은행');
      await expect(customName).toBeHidden();

      await trigger.click();
      await search.fill('우리 동네 은행');
      await register.click();
      await customName.fill('우리 동네 은행');
      await panel.getByLabel('대표 색상').fill('#31816c');
      await panel.getByRole('button', { name: '등록 후 적용' }).click();
      await expect(trigger).toHaveText('우리 동네 은행');

      await trigger.click();
      await search.fill('동네');
      await expect(
        list.getByRole('option', { name: '우리 동네 은행' }),
      ).toHaveAttribute('aria-selected', 'true');
      await list.getByRole('option', { name: '미지정', exact: true }).click();
      await expect(trigger).toHaveText('금융사 선택');

      await trigger.click();
      await search.fill('동네');
      await list.getByRole('option', { name: '우리 동네 은행' }).click();
      await expect(trigger).toHaveText('우리 동네 은행');
    });
  });
}

test('수입·지출·저축의 금융사 색상과 선택을 저장하고 미지정 색상을 복원한다', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 1280, height: 800 });
  await openExample(page, {
    ...example,
    groups: [],
    customInstitutions: [],
    nodes: [
      { id: 'pay', type: 'income', name: '급여', position: { x: 0, y: 100 } },
      {
        id: 'bank',
        type: 'account',
        name: '입금 계좌',
        position: { x: 180, y: 100 },
      },
      {
        id: 'bill',
        type: 'expense',
        category: 'consumption',
        name: '생활비',
        position: { x: 360, y: 0 },
      },
      {
        id: 'irp-one',
        type: 'expense',
        category: 'saving',
        name: 'IRP',
        position: { x: 360, y: 100 },
      },
      {
        id: 'irp-two',
        type: 'expense',
        category: 'saving',
        name: 'IRP',
        position: { x: 360, y: 200 },
      },
    ],
    edges: [
      {
        id: 'salary',
        source: 'pay',
        target: 'bank',
        min: 3000000,
        max: 3000000,
      },
      {
        id: 'living',
        source: 'bank',
        target: 'bill',
        min: 1000000,
        max: 1000000,
      },
      {
        id: 'saving-one',
        source: 'bank',
        target: 'irp-one',
        min: 200000,
        max: 200000,
      },
      {
        id: 'saving-two',
        source: 'bank',
        target: 'irp-two',
        min: 300000,
        max: 300000,
      },
    ],
  });

  const node = (id: string) =>
    page.locator(`.react-flow__node-money[data-id="${id}"]`);
  const navigation = page.getByRole('complementary', {
    name: '다이어그램 탐색',
  });
  const nodeNames = new Map([
    ['pay', '급여'],
    ['bank', '입금 계좌'],
    ['bill', '생활비'],
    ['irp-one', 'IRP'],
    ['irp-two', 'IRP'],
  ]);
  async function selectFlowNode(id: string) {
    await navigation
      .getByRole('button', { name: nodeNames.get(id), exact: true })
      .nth(id === 'irp-two' ? 1 : 0)
      .click();
    await expect(node(id)).toHaveClass(/\bselected\b/);
  }
  const fill = (id: string) => node(id).locator('.money-node > svg > rect');
  const panel = page.getByRole('complementary', { name: '속성 패널' });
  const trigger = panel.getByRole('button', { name: /^금융사 / });
  const search = panel.getByPlaceholder('금융사 이름 검색');
  const list = panel.getByRole('listbox', { name: '금융사 목록' });
  const metrics = page.locator('#editor-main > .metrics .metric strong');
  const flows = [
    { id: 'pay', name: '급여', fallback: '#e2f5ee' },
    { id: 'bill', name: '생활비', fallback: '#ffffff' },
    { id: 'irp-one', name: 'IRP', fallback: '#ecf5e6' },
  ];

  async function chooseBrand(name: string) {
    await trigger.click();
    await search.fill(name);
    await list.getByRole('option', { name, exact: true }).click();
  }

  for (const { id, fallback } of flows) {
    await expect(fill(id)).toHaveAttribute('fill', fallback);
  }
  await expect(fill('irp-two')).toHaveAttribute('fill', '#ecf5e6');
  await expect(metrics.first()).toBeVisible();
  const monthlyAmounts = await metrics.allTextContents();

  await selectFlowNode('bank');
  await chooseBrand('KB국민은행');
  await expect(fill('bank')).toHaveAttribute('fill', '#ffebc4');

  for (const { id, name } of flows) {
    await selectFlowNode(id);
    await expect(trigger).toHaveText('금융사 선택');
    await chooseBrand('KB국민은행');
    await expect(trigger).toHaveText('KB국민은행');
    await expect(fill(id)).toHaveAttribute(
      'fill',
      id === 'bill' ? '#ffffff' : '#ffebc4',
    );
    await expect(node(id).locator('.money-node > svg > text')).toHaveText(name);
  }

  await selectFlowNode('irp-two');
  await chooseBrand('카카오뱅크');
  await expect(fill('irp-two')).toHaveAttribute('fill', '#fff5b0');
  await expect(fill('irp-one')).toHaveAttribute('fill', '#ffebc4');
  await expect(node('irp-two').locator('.money-node > svg > text')).toHaveText(
    'IRP',
  );
  await expect(panel.getByLabel('분류')).toHaveValue('saving');

  await trigger.click();
  await search.fill('KB국민은행');
  await search.press('Escape');
  await expect(list).toBeHidden();
  await expect(trigger).toHaveText('카카오뱅크');
  await expect(fill('irp-two')).toHaveAttribute('fill', '#fff5b0');

  await trigger.click();
  await panel.getByRole('button', { name: '+ 새 금융사 등록' }).click();
  await panel.getByLabel('새 금융사 이름').fill('테스트 증권');
  await panel.getByLabel('대표 색상').fill('#6e32ad');
  await panel.getByRole('button', { name: '등록 후 적용' }).click();
  await expect(trigger).toHaveText('테스트 증권');
  await expect(fill('irp-two')).toHaveAttribute('fill', '#ebe2f4');
  await expect(node('irp-two')).not.toContainText('테스트 증권');
  await expect(metrics).toHaveText(monthlyAmounts);

  await expect(
    page.getByRole('status').filter({ hasText: '클라우드에 저장됨' }),
  ).toBeVisible();
  await page.reload();
  await chooseSavedFlow(page, example.name);
  await expect(metrics).toHaveText(monthlyAmounts);
  await expect(fill('bank')).toHaveAttribute('fill', '#ffebc4');

  await selectFlowNode('irp-two');
  await expect(trigger).toHaveText('테스트 증권');
  await expect(fill('irp-two')).toHaveAttribute('fill', '#ebe2f4');
  await expect(panel.getByLabel('분류')).toHaveValue('saving');

  for (const { id, fallback } of flows) {
    await selectFlowNode(id);
    await expect(trigger).toHaveText('KB국민은행');
    await expect(fill(id)).toHaveAttribute(
      'fill',
      id === 'bill' ? '#ffffff' : '#ffebc4',
    );
    await chooseBrand('미지정');
    await expect(trigger).toHaveText('금융사 선택');
    await expect(fill(id)).toHaveAttribute('fill', fallback);
  }
  await expect(metrics).toHaveText(monthlyAmounts);
});
