import { expect, test, type Page } from '@playwright/test';
import { openConfiguredApp, restoreSession } from './cloudAppFixture';
import { openAuthenticated } from './exampleFixture';

async function updateApproval(page: Page, key: string, value: string) {
  await page.evaluate(
    ({ key, value }) => {
      localStorage.setItem(key, value);
      document.dispatchEvent(new Event('test-cloud-access'));
    },
    { key, value },
  );
}

for (const width of [390, 1440]) {
  test(`사용자 관리 로딩과 로그인을 뷰포트 가운데에 표시한다 (${width}px)`, async ({
    page,
  }) => {
    const height = 844;
    await page.setViewportSize({ width, height });
    let releaseModule!: () => void;
    const cloudModuleGate = new Promise<void>((resolve) => {
      releaseModule = resolve;
    });
    try {
      await openConfiguredApp(page, '#users', {
        styles: true,
        cloudModuleGate,
      });
      const loading = page
        .getByRole('status')
        .filter({ hasText: '화면을 여는 중…' });
      await expect(loading).toBeVisible();
      const box = (await loading.boundingBox())!;
      expect(box.x + box.width / 2).toBeCloseTo(width / 2, 0);
      expect(box.y + box.height / 2).toBeCloseTo(height / 2, 0);
    } finally {
      releaseModule();
    }
    await restoreSession(page);
    const heading = page.getByRole('heading', { name: '사용자 관리' });
    const login = page.getByRole('button', { name: 'Google로 로그인' });
    await expect(login).toBeVisible();
    const headingBox = (await heading.boundingBox())!;
    const loginBox = (await login.boundingBox())!;
    expect(loginBox.x + loginBox.width / 2).toBeCloseTo(width / 2, 0);
    expect((headingBox.y + loginBox.y + loginBox.height) / 2).toBeCloseTo(
      height / 2,
      0,
    );
  });

  test(`개인 클라우드 승인 확인을 뷰포트 가운데에 표시한다 (${width}px)`, async ({
    page,
  }) => {
    const height = 844;
    await page.setViewportSize({ width, height });
    await page.addInitScript(() =>
      localStorage.setItem('test-cloud-access', 'pending'),
    );
    await openAuthenticated(page, '#cloud');
    const status = page
      .getByRole('status')
      .filter({ hasText: '개인 클라우드를 여는 중…' });
    await expect(status).toBeVisible();
    const heading = (await page
      .getByRole('heading', { name: 'Money Flow' })
      .boundingBox())!;
    const box = (await status.boundingBox())!;
    expect(box.x + box.width / 2).toBeCloseTo(width / 2, 0);
    expect((heading.y + box.y + box.height) / 2).toBeCloseTo(height / 2, 0);
  });

  test(`관리자 메뉴에서 계정을 관리하고 역할 회수 시 화면을 닫는다 (${width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript(() =>
      localStorage.setItem('test-service-role', 'admin'),
    );
    await openAuthenticated(page);
    await expect(
      page.getByRole('heading', { name: '내 자금 흐름' }),
    ).toBeVisible();
    await expect(page.getByText('계정 메뉴', { exact: true })).toBeVisible();
    await page.getByText('계정 메뉴', { exact: true }).click();
    await page.getByRole('link', { name: '사용자 관리' }).click();
    await expect(page).toHaveURL(/#users$/);
    const list = page.getByRole('list', { name: '사용자 목록' });
    await expect(
      list
        .getByRole('group', { name: 'test@example.test 역할' })
        .getByRole('radio', { name: '관리자', exact: true }),
    ).toBeDisabled();
    await expect(list.getByRole('button', { name: '비활성화' })).toBeDisabled();

    const email = page.getByLabel('등록할 이메일');
    const add = page.getByRole('button', { name: '이메일 추가' });
    await email.fill('invalid');
    await add.click();
    await expect(page.getByRole('alert')).toHaveText(
      '올바른 이메일 주소를 입력하세요.',
    );
    await email.fill('NEW@Example.test');
    await add.click();
    const row = list
      .getByRole('listitem')
      .filter({ hasText: 'new@example.test' });
    const adminRole = row.getByRole('radio', { name: '관리자', exact: true });
    await expect(row.getByRole('radio', { name: '일반 사용자' })).toBeChecked();
    await expect(row.getByText('활성', { exact: true })).toBeVisible();
    await email.fill('new@example.test');
    await add.click();
    await expect(page.getByRole('alert')).toHaveText(
      '이미 등록된 이메일입니다.',
    );
    await page.getByRole('searchbox', { name: '이메일 검색' }).fill('NEW@');
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await adminRole.click();
    await expect(adminRole).toBeChecked();
    await row.getByRole('button', { name: '비활성화' }).click();
    await expect(row.getByText('비활성', { exact: true })).toBeVisible();
    await row.getByRole('button', { name: '활성화', exact: true }).click();
    await expect(row.getByText('활성', { exact: true })).toBeVisible();

    await updateApproval(page, 'test-service-role', 'user');
    await expect(list).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveText(
      '관리자만 사용자 관리에 접근할 수 있습니다.',
    );
  });

  test(`일반 사용자의 직접 접근을 거부하고 승인 회수 시 편집기를 닫는다 (${width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openAuthenticated(page, '#users');
    await expect(page.getByRole('alert')).toHaveText(
      '관리자만 사용자 관리에 접근할 수 있습니다.',
    );
    await expect(page.getByLabel('등록할 이메일')).toHaveCount(0);
    await page.getByRole('link', { name: '내 자금 흐름' }).click();
    await expect(
      page.getByRole('heading', { name: '내 자금 흐름' }),
    ).toBeVisible();
    await expect(page.getByText('계정 메뉴', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: '새로 만들기' }).click();
    await expect(page.locator('.topbar')).toBeVisible();

    await updateApproval(page, 'test-cloud-access', 'denied');
    await expect(page.getByRole('alert')).toHaveText(
      '이 계정은 개인 클라우드 사용 승인이 필요합니다.',
    );
    await expect(page.locator('.topbar')).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('alert')).toHaveText(
      '이 계정은 개인 클라우드 사용 승인이 필요합니다.',
    );
    await expect(
      page.getByRole('region', { name: '개인 클라우드 계정' }),
    ).toHaveCount(0);
  });
}

test('검증되지 않은 Google 이메일은 승인 구독을 시작하지 않는다', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('test-unverified-email', 'true');
    localStorage.setItem('test-cloud-access', 'pending');
  });
  await openAuthenticated(page, '#cloud');
  await expect(page.getByRole('alert')).toHaveText(
    '이 계정은 개인 클라우드 사용 승인이 필요합니다.',
  );
  await expect(
    page.getByRole('region', { name: '개인 클라우드 계정' }),
  ).toHaveCount(0);
});

test('내 자금 흐름 팝업 제목 줄에서 사용자 관리와 로그아웃에 접근한다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() =>
    localStorage.setItem('test-service-role', 'admin'),
  );
  await openAuthenticated(page);
  await page.getByRole('button', { name: '새로 만들기' }).click();
  await page.getByRole('button', { name: '내 자금 흐름' }).click();

  const dialog = page.getByRole('dialog', { name: '내 자금 흐름' });
  await expect(
    dialog.getByRole('heading', { name: '클라우드 저장 목록' }),
  ).toBeVisible();
  const title = (await dialog
    .getByRole('heading', { name: '내 자금 흐름' })
    .boundingBox())!;
  const logout = (await dialog
    .getByRole('button', { name: '로그아웃' })
    .boundingBox())!;
  expect(title.y).toBeLessThan(logout.y + logout.height);
  expect(logout.y).toBeLessThan(title.y + title.height);
  await dialog.getByRole('link', { name: '사용자 관리' }).click();
  await expect(page).toHaveURL(/#users$/);
});
