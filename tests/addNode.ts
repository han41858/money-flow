import type { Page } from '@playwright/test';

export async function addNode(page: Page, name: string) {
  const sidebar = page.getByRole('complementary', { name: '다이어그램 탐색' });
  await sidebar.getByRole('button', { name: '노드 추가', exact: true }).click();
  await sidebar.getByRole('button', { name, exact: true }).click();
}
