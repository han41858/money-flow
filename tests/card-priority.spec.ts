import { expect, test } from '@playwright/test';
import { example } from '../src/app/example';
import type { Diagram } from '../src/types/diagram';
import { chooseSavedFlow, openExample } from './exampleFixture';
import { selectNode } from './gestures';

for (const width of [390, 1440]) {
  test(`${width}px에서 카드의 사용 우선순위를 편집한다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const diagram: Diagram = {
      ...example,
      groups: [],
      edges: [],
      nodes: Array.from({ length: width === 390 ? 1 : 3 }, (_, index) => ({
        id: `priority-card-${index}`,
        type: 'card',
        name: `테스트 카드 ${index + 1}`,
        position: { x: 50, y: 80 + index * 85 },
      })),
    };
    await openExample(page, diagram);
    const card = (index: number) =>
      page.locator(`.react-flow__node-money[data-id="priority-card-${index}"]`);
    const badge = (index: number) =>
      card(index).locator('.node-priority-badge');
    const priority = page.getByLabel('사용 우선순위', { exact: true });
    const inspector = page.getByRole('complementary', { name: '속성 패널' });
    await selectNode(card(0));
    await expect(priority).toBeVisible();
    await expect(priority).toHaveValue('');
    await expect(priority.locator('option')).toHaveText([
      '미지정',
      ...Array.from({ length: 9 }, (_, index) => `${index + 1}순위`),
    ]);
    await expect(badge(0)).toHaveCount(0);
    await priority.selectOption('1');
    await expect(badge(0)).toHaveText('1');
    await priority.selectOption('');
    await expect(badge(0)).toHaveCount(0);
    await priority.selectOption('1');
    await inspector.getByRole('button', { name: '속성 닫기' }).click();
    await expect(priority).toBeHidden();
    await expect(badge(0)).toBeVisible();

    const circle = badge(0).locator('circle');
    await expect(circle).toHaveAttribute('fill', '#243b64');
    await expect(circle).toHaveAttribute('stroke', '#fff');
    await expect(badge(0).locator('text')).toHaveAttribute('fill', '#fff');
    const nodeBox = (await card(0).boundingBox())!;
    const badgeBox = (await circle.boundingBox())!;
    expect(badgeBox.x).toBeLessThan(nodeBox.x);
    expect(badgeBox.y).toBeLessThan(nodeBox.y);

    if (width === 390) {
      await selectNode(card(0));
      await expect(priority).toHaveValue('1');
      return;
    }

    await selectNode(card(1));
    await priority.selectOption('2');
    await expect(badge(0)).toHaveText('1');
    await expect(badge(1)).toHaveText('2');
    await expect(badge(2)).toHaveCount(0);
    await priority.selectOption('1');
    await expect(badge(0)).toHaveText('1');
    await expect(badge(1)).toHaveText('1');

    await inspector.getByLabel('유형', { exact: true }).selectOption('account');
    await expect(priority).toHaveCount(0);
    await expect(badge(1)).toHaveCount(0);
    await page.getByRole('button', { name: '실행 취소' }).click();
    await expect(badge(1)).toHaveText('1');
    await page.getByRole('button', { name: '다시 실행' }).click();
    await expect(badge(1)).toHaveCount(0);
    await selectNode(card(1));
    await inspector.getByLabel('유형', { exact: true }).selectOption('card');
    await expect(priority).toHaveValue('');

    await expect(
      page.getByRole('status').filter({ hasText: '클라우드에 저장됨' }),
    ).toBeVisible();
    await page.reload();
    await chooseSavedFlow(page, diagram.name);
    await expect(badge(0)).toHaveText('1');
    await expect(badge(1)).toHaveCount(0);
    await expect(badge(2)).toHaveCount(0);
  });
}
