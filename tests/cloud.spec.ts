import { expect, test } from '@playwright/test';
import { openExample } from './exampleFixture';
import { example } from '../src/app/example';

// CI builds without Firebase settings or external Google credentials.
test('Firebase 미설정 환경에서는 개인 클라우드 계정 영역을 열지 않는다', async ({
  page,
}) => {
  await page.goto('/#cloud');
  await expect(
    page.getByRole('heading', { name: '개인 클라우드' }),
  ).toBeVisible();
  await expect(
    page.getByText('이 환경에서는 Google 로그인이 설정되지 않았습니다.'),
  ).toBeVisible();
  await expect(
    page.getByRole('region', { name: '개인 클라우드 계정' }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Google로 로그인' }),
  ).toHaveCount(0);
});

test('개인 클라우드 화면에서 돌아와 로컬 흐름을 계속 편집한다', async ({
  page,
}) => {
  await openExample(page);
  await page.getByRole('button', { name: '내 자금 흐름', exact: true }).click();
  const library = page.getByRole('dialog', { name: '내 자금 흐름' });
  await expect(
    library.getByRole('link', { name: '개인 클라우드' }),
  ).toBeVisible();
  await library.getByRole('link', { name: '개인 클라우드' }).click();
  await page.getByRole('link', { name: '로컬 편집으로 돌아가기' }).click();
  await expect(
    page.getByRole('main', { name: example.name, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: '내 자금 흐름', exact: true }),
  ).toBeEnabled();
});
