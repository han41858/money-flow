import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { build } from 'vite';

let script: string;

test.beforeAll(async () => {
  const file = (path: string) => fileURLToPath(new URL(path, import.meta.url));
  const result = await build({
    configFile: false,
    envFile: false,
    logLevel: 'error',
    esbuild: { jsx: 'automatic' },
    resolve: { alias: { 'firebase/auth': file('./cloudAuthFixture.ts') } },
    define: {
      'process.env.NODE_ENV': JSON.stringify('production'),
      'import.meta.env.VITE_FIREBASE_API_KEY': JSON.stringify('test-key'),
      'import.meta.env.VITE_FIREBASE_AUTH_DOMAIN':
        JSON.stringify('test.invalid'),
      'import.meta.env.VITE_FIREBASE_PROJECT_ID':
        JSON.stringify('test-project'),
      'import.meta.env.VITE_FIREBASE_APP_ID': JSON.stringify('test-app'),
    },
    build: {
      write: false,
      lib: {
        entry: file('../src/main.tsx'),
        name: 'MoneyFlow',
        formats: ['iife'],
      },
    },
  });
  const entry = (Array.isArray(result) ? result : [result])
    .flatMap((output) => ('output' in output ? output.output : []))
    .find((file) => file.type === 'chunk' && file.isEntry);
  if (!entry || entry.type !== 'chunk') {
    throw new Error('Cloud authentication test bundle is missing.');
  }
  script = entry.code;
});

async function authEvent(page: Page, event: string, errorCode?: string) {
  await page.evaluate(
    ({ event, errorCode }) => {
      document.dispatchEvent(new CustomEvent(event, { detail: errorCode }));
    },
    { event, errorCode },
  );
}

async function restoreSession(page: Page) {
  await expect(page.locator('html')).toHaveAttribute(
    'data-test-auth-subscribed',
    'true',
  );
  await authEvent(page, 'test-auth-restore');
}

async function openCloud(page: Page) {
  await page.route('**/cloud-session-test.js', (route) =>
    route.fulfill({ contentType: 'application/javascript', body: script }),
  );
  await page.route('**/cloud-session-test', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><meta charset="utf-8"><div id="root"></div><script src="/cloud-session-test.js"></script>',
    }),
  );
  await page.goto('/cloud-session-test#cloud');
  await expect(page.getByRole('status')).toHaveText('로그인 상태 확인 중…');
}

test('설정된 클라우드는 로그인과 로그아웃을 처리하고 새로고침 후 상태를 복원한다', async ({
  page,
}) => {
  await openCloud(page);
  const account = page.getByRole('region', { name: '개인 클라우드 계정' });
  const login = page.getByRole('button', { name: 'Google로 로그인' });
  const logout = page.getByRole('button', { name: '로그아웃' });
  await expect(account).toHaveCount(0);
  await expect(login).toHaveCount(0);
  await restoreSession(page);
  await expect(login).toBeEnabled();
  await expect(account).toHaveCount(0);
  await login.click();
  await expect(login).toBeDisabled();
  await expect(page.getByRole('status')).toHaveText(
    'Google 로그인 창에서 계속하세요.',
  );
  await authEvent(page, 'test-auth-success');
  await expect(account).toBeVisible();
  await expect(logout).toBeEnabled();

  await page.reload();
  await expect(page.getByRole('status')).toHaveText('로그인 상태 확인 중…');
  await expect(account).toHaveCount(0);
  await restoreSession(page);
  await expect(account).toBeVisible();
  await logout.click();
  await expect(logout).toBeDisabled();
  await expect(page.getByRole('status')).toHaveText('로그아웃 중…');
  await authEvent(page, 'test-auth-success');
  await expect(login).toBeEnabled();

  await page.reload();
  await expect(page.getByRole('status')).toHaveText('로그인 상태 확인 중…');
  await restoreSession(page);
  await expect(login).toBeEnabled();
  await expect(account).toHaveCount(0);
});

test('로그인 취소와 오류, 로그아웃 실패를 구분하고 다시 시도할 수 있다', async ({
  page,
}) => {
  await openCloud(page);
  await restoreSession(page);
  const login = page.getByRole('button', { name: 'Google로 로그인' });
  const logout = page.getByRole('button', { name: '로그아웃' });
  await login.click();
  await authEvent(page, 'test-auth-failure', 'auth/popup-closed-by-user');
  await expect(page.getByRole('status')).toContainText('취소되거나 거부');
  await expect(page.getByRole('alert')).toHaveCount(0);

  await login.click();
  await authEvent(page, 'test-auth-failure', 'auth/network-request-failed');
  await expect(page.getByRole('alert')).toContainText(
    '네트워크에 연결할 수 없습니다',
  );
  await expect(login).toBeEnabled();

  await login.click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await authEvent(page, 'test-auth-success');
  await logout.click();
  await authEvent(page, 'test-auth-failure', 'auth/network-request-failed');
  await expect(page.getByRole('alert')).toContainText(
    '로그아웃에 실패했습니다',
  );
  await expect(logout).toBeEnabled();
});
