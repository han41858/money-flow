import { expect, test } from '@playwright/test';
import { example } from '../src/app/example';
import { openExample } from './exampleFixture';
import { selectNode } from './gestures';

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
      await selectNode(
        page.locator('.react-flow__node-money[data-id="joint"]'),
      );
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
