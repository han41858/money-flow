import { openBlank } from './exampleFixture';
import { expect, test, type Locator } from '@playwright/test';

for (const width of [1280, 390]) {
  test.describe(`${width}px 노드 추가 메뉴`, () => {
    const mobile = width === 390;
    test.use({ viewport: { width, height: 800 }, hasTouch: mobile });

    test('단일 메뉴에서 지출 분류를 선택하고 한 번에 실행 취소한다', async ({
      page,
    }) => {
      await openBlank(page);
      const activate = (target: Locator) =>
        mobile ? target.tap() : target.click();
      const openTools = async () => {
        if (mobile)
          await activate(page.getByRole('button', { name: '편집 도구 열기' }));
      };
      await openTools();

      const sidebar = page.getByRole('complementary', {
        name: '다이어그램 탐색',
      });
      const nodes = page.locator('.react-flow__node-money');
      const tools = sidebar.locator('.add-tools');
      const trigger = tools.getByRole('button', { name: '노드 추가' });
      await expect(tools.getByRole('button')).toHaveCount(1);
      await expect(trigger).toBeVisible();
      const flow = tools.getByRole('group', { name: '돈의 흐름' });
      const methods = tools.getByRole('group', { name: '계좌·결제 수단' });
      const income = flow.getByRole('button', { name: '수입', exact: true });
      const saving = flow.getByRole('button', {
        name: '저축/투자',
        exact: true,
      });
      const expense = flow.getByRole('button', { name: '지출', exact: true });
      const options = tools.locator('.add-node-options').getByRole('button');

      await trigger.focus();
      await page.keyboard.press('Enter');
      await expect(flow.getByRole('button')).toHaveText([
        '수입',
        '지출',
        '저축/투자',
      ]);
      await expect(methods.getByRole('button')).toHaveText(['계좌', '카드']);
      await expect(
        flow.getByRole('heading', { name: '돈의 흐름' }),
      ).toBeVisible();
      await expect(
        methods.getByRole('heading', { name: '계좌·결제 수단' }),
      ).toBeVisible();
      for (const item of await options.all()) {
        await expect(item).toBeInViewport({ ratio: 1 });
      }
      await page.keyboard.press('Tab');
      await expect(income).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(trigger).toBeFocused();
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      await expect(flow).toBeHidden();
      await expect(nodes).toHaveCount(0);

      await activate(trigger);
      await activate(sidebar.getByText('편집 도구', { exact: true }));
      await expect(flow).toBeHidden();
      await expect(nodes).toHaveCount(0);

      const inspector = page.getByRole('complementary', { name: '속성 패널' });
      const category = inspector.getByLabel('분류', { exact: true });
      const undoButton = page.getByRole('button', {
        name: '실행 취소',
        exact: true,
      });
      const undo = async () => {
        if (mobile) await page.keyboard.press('Escape');
        await activate(undoButton);
        await expect(nodes).toHaveCount(0);
      };

      await activate(trigger);
      if (mobile) {
        await activate(saving);
      } else {
        await page.keyboard.press('Tab');
        await page.keyboard.press('Tab');
        await page.keyboard.press('Tab');
        await expect(saving).toBeFocused();
        await page.keyboard.press('Enter');
      }
      await expect(flow).toBeHidden();
      await expect(nodes).toHaveCount(1);
      await expect(category).toBeVisible();
      await expect(category).toHaveValue('saving');
      await undo();

      await openTools();
      await activate(trigger);
      await activate(expense);
      await expect(flow).toBeHidden();
      await expect(nodes).toHaveCount(1);
      await expect(category).toBeVisible();
      await expect(category).toHaveValue('consumption');
      await undo();
    });
  });
}
