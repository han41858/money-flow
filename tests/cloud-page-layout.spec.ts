import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  openConfiguredApp,
  restoreSession,
  simulateOnline,
} from './cloudAppFixture';

const mobile = { width: 390, height: 844 };
const sharedFlow = '#d=owner/audit';
const malformedFlow = '#d=owner/%2F';

async function expectCentered(page: Page, elements: Locator[]) {
  const { width, height } = page.viewportSize()!;
  const boxes = await Promise.all(
    elements.map(async (element) => {
      await expect(element).toBeVisible();
      const box = (await element.boundingBox())!;
      expect(box.width).toBeGreaterThan(0);
      expect(box.height).toBeGreaterThan(0);
      return box;
    }),
  );
  const left = Math.min(...boxes.map(({ x }) => x));
  const right = Math.max(...boxes.map(({ x, width }) => x + width));
  const top = Math.min(...boxes.map(({ y }) => y));
  const bottom = Math.max(...boxes.map(({ y, height }) => y + height));

  expect.soft(Math.abs((left + right) / 2 - width / 2)).toBeLessThanOrEqual(1);
  expect.soft(Math.abs((top + bottom) / 2 - height / 2)).toBeLessThanOrEqual(1);
  expect.soft(left).toBeGreaterThanOrEqual(0);
  expect.soft(right).toBeLessThanOrEqual(width);
  expect.soft(top).toBeGreaterThanOrEqual(0);
  expect.soft(bottom).toBeLessThanOrEqual(height);
  expect
    .soft(await page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(width);
}

for (const viewport of [mobile, { width: 1440, height: 900 }]) {
  test(`공유 흐름 로그인 화면은 가운데에 표시된다 (${viewport.width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await simulateOnline(page);
    await openConfiguredApp(page, sharedFlow, { styles: true });
    await restoreSession(page);

    const heading = page.getByRole('heading', { name: '공유 흐름' });
    const login = page.getByRole('button', { name: 'Google로 로그인' });
    await expect(login).toBeEnabled();
    await expectCentered(page, [heading, login]);
  });

  test(`잘못된 공유 링크 안내는 가운데에 표시된다 (${viewport.width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openConfiguredApp(page, malformedFlow, { styles: true });

    const heading = page.getByRole('heading', { name: '공유 흐름' });
    const alert = page.getByRole('alert');
    const home = page.getByRole('link', { name: '홈으로 돌아가기' });
    await expect(alert).toHaveText('공유 링크 형식이 올바르지 않습니다.');
    await expectCentered(page, [heading, alert, home]);
  });
}

for (const { hash, title } of [
  { hash: '#cloud', title: 'Money Flow' },
  { hash: '#users', title: '사용자 관리' },
  { hash: '#invite=%2F', title: '흐름 초대' },
]) {
  test(`${hash} 인증 확인과 로그인 화면은 같은 정렬을 유지한다`, async ({
    page,
  }) => {
    await page.setViewportSize(mobile);
    await simulateOnline(page);
    await openConfiguredApp(page, hash, { styles: true });

    const heading = page.getByRole('heading', { name: title });
    const status = page.getByRole('status');
    await expect(status).toHaveText('로그인 상태 확인 중…');
    await expectCentered(page, [heading, status]);
    await restoreSession(page);

    const login = page.getByRole('button', { name: 'Google로 로그인' });
    await expect(login).toBeEnabled();
    await expectCentered(page, [heading, login]);

    await login.click();
    await expect(status).toHaveText('Google 로그인 창에서 계속하세요.');
    await expect(login).toBeDisabled();
    await expectCentered(page, [heading, login, status]);
  });
}

test('공유 화면 모듈 로딩에서 문서 권한 오류까지 중앙 정렬을 유지한다', async ({
  page,
}) => {
  await page.setViewportSize(mobile);
  await simulateOnline(page);
  await page.addInitScript(() => {
    localStorage.setItem('test-cloud-session', 'test-user');
  });

  let releaseModule!: () => void;
  const cloudModuleGate = new Promise<void>((resolve) => {
    releaseModule = resolve;
  });
  const status = page.getByRole('status');
  try {
    await openConfiguredApp(page, sharedFlow, {
      cloudModuleGate,
      styles: true,
    });
    await expect(status).toHaveText('화면을 여는 중…');
    await expectCentered(page, [status]);
  } finally {
    releaseModule();
  }

  const heading = page.getByRole('heading', { name: '공유 흐름' });
  await expect(status).toHaveText('로그인 상태 확인 중…');
  await expectCentered(page, [heading, status]);
  await restoreSession(page);

  const alert = page.getByRole('alert');
  const retry = page.getByRole('button', { name: '다시 시도' });
  const home = page.getByRole('link', { name: '내 자금 흐름' });
  const logout = page.getByRole('button', { name: '로그아웃' });
  await expect(alert).toHaveText('이 흐름을 열 수 있는 권한이 없습니다.');
  await expectCentered(page, [heading, alert, retry, home, logout]);
});

test('승인이 필요한 개인 클라우드 계정 안내와 로그아웃은 가운데에 표시된다', async ({
  page,
}) => {
  await page.setViewportSize(mobile);
  await simulateOnline(page);
  await page.addInitScript(() => {
    localStorage.setItem('test-cloud-session', 'test-user');
    localStorage.setItem('test-cloud-access', 'denied');
  });
  await openConfiguredApp(page, '#cloud', { styles: true });
  await restoreSession(page);

  const alert = page.getByRole('alert');
  await expect(alert).toHaveText(
    '이 계정은 개인 클라우드 사용 승인이 필요합니다.',
  );
  await expectCentered(page, [
    page.getByRole('heading', { name: 'Money Flow' }),
    alert,
    page.getByRole('button', { name: '로그아웃' }),
  ]);
});

test('로그인 후 사용할 수 없는 초대 안내는 가운데에 표시된다', async ({
  page,
}) => {
  await page.setViewportSize(mobile);
  await simulateOnline(page);
  await page.addInitScript(() => {
    localStorage.setItem('test-cloud-session', 'test-user');
  });
  await openConfiguredApp(page, '#invite=%2F', { styles: true });
  await restoreSession(page);

  const alert = page.getByRole('alert');
  await expect(alert).toHaveText(
    '사용할 수 없는 초대입니다. 링크와 로그인 계정을 확인하세요.',
  );
  await expectCentered(page, [
    page.getByRole('heading', { name: '흐름 초대' }),
    alert,
    page.getByRole('button', { name: '로그아웃' }),
    page.getByRole('link', { name: '내 자금 흐름' }),
  ]);
});

test('깨진 공개 스냅샷은 로그인 없이 중앙에 오류를 표시한다', async ({
  page,
}) => {
  await page.setViewportSize(mobile);
  await openConfiguredApp(page, '#share', { styles: true });

  await expectCentered(page, [
    page.getByRole('heading', { name: '공유 흐름' }),
    page.getByRole('alert'),
    page.getByRole('link', { name: '내 자금 흐름 열기' }),
  ]);
  await expect(
    page.getByRole('button', { name: 'Google로 로그인' }),
  ).toHaveCount(0);
});

for (const { hash, title, message } of [
  {
    hash: '#cloud',
    title: '개인 클라우드',
    message: '이 환경에서는 Google 로그인이 설정되지 않았습니다.',
  },
  {
    hash: sharedFlow,
    title: '공유 흐름',
    message: '이 환경에서는 클라우드 공유 링크를 열 수 없습니다.',
  },
]) {
  test(`${hash} Firebase 미설정 안내는 가운데에 표시된다`, async ({ page }) => {
    await page.setViewportSize(mobile);
    await openConfiguredApp(page, hash, { configured: false, styles: true });

    const alert = page.getByRole('alert');
    await expect(alert).toHaveText(message);
    const elements = [page.getByRole('heading', { name: title }), alert];
    if (hash === sharedFlow) {
      elements.push(page.getByRole('link', { name: '홈으로 돌아가기' }));
    }
    await expectCentered(page, elements);
  });
}

test('높이가 부족하면 공유 오류 안내를 처음부터 끝까지 스크롤할 수 있다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 240, height: 110 });
  await openConfiguredApp(page, malformedFlow, { styles: true });

  const heading = page.getByRole('heading', { name: '공유 흐름' });
  const home = page.getByRole('link', { name: '홈으로 돌아가기' });
  await expect(heading).toBeInViewport({ ratio: 1 });
  const { scrollWidth, clientWidth, scrollHeight, clientHeight } =
    await page.evaluate(() => {
      const { scrollWidth, clientWidth, scrollHeight, clientHeight } =
        document.documentElement;
      return { scrollWidth, clientWidth, scrollHeight, clientHeight };
    });
  expect(scrollWidth).toBe(clientWidth);
  expect(scrollHeight).toBeGreaterThan(clientHeight);
  await home.scrollIntoViewIfNeeded();
  await expect(home).toBeInViewport({ ratio: 1 });
});
