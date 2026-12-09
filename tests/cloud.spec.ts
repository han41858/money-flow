import { expect, test } from '@playwright/test';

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

test('Firebase 미설정 홈과 예전 편집 주소에서 편집기가 열리지 않는다', async ({
  page,
}) => {
  for (const path of ['/', '/#local']) {
    await page.goto(path);
    await expect(page.getByRole('alert')).toContainText(
      'Google 로그인이 설정되지 않았습니다',
    );
    await expect(page.locator('#editor-main')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '새로 만들기' })).toHaveCount(
      0,
    );
    await expect(page.getByLabel('JSON 파일 선택')).toHaveCount(0);
  }
});
