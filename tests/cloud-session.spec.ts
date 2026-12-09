import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { build } from 'vite';
import { addNode } from './addNode';
import { seedExample } from './exampleFixture';
import { example } from '../src/app/example';
import { encodeShare } from '../src/features/sharing/codec';
import { exactAmount } from '../src/features/edges/money';

let entryFile: string;
const assets = new Map<string, string>();
const assetPath = '/cloud-session-assets/';

test.beforeAll(async () => {
  const file = (path: string) => fileURLToPath(new URL(path, import.meta.url));
  const result = await build({
    configFile: false,
    envFile: false,
    logLevel: 'error',
    esbuild: { jsx: 'automatic' },
    resolve: {
      alias: {
        'firebase/auth': file('./cloudAuthFixture.ts'),
        '../../lib/storage/cloud': file('./cloudStorageFixture.ts'),
      },
    },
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
        formats: ['es'],
        fileName: () => 'cloud-session-test.js',
      },
      rollupOptions: { output: { chunkFileNames: '[name]-[hash].js' } },
    },
  });
  const files = (Array.isArray(result) ? result : [result]).flatMap((output) =>
    'output' in output ? output.output : [],
  );
  for (const file of files) {
    if (file.type === 'chunk') {
      assets.set(file.fileName, file.code);
      if (file.isEntry) entryFile = file.fileName;
    } else if (typeof file.source === 'string') {
      assets.set(file.fileName, file.source);
    }
  }
  if (!entryFile) {
    throw new Error('Cloud authentication test bundle is missing.');
  }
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

async function openConfiguredApp(
  page: Page,
  hash = '',
  {
    cloudModuleGate,
    styles = false,
  }: {
    cloudModuleGate?: Promise<void>;
    styles?: boolean;
  } = {},
) {
  await page.route('**/cloud-session-assets/*', async (route) => {
    const path = new URL(route.request().url()).pathname.slice(
      assetPath.length,
    );
    const body = assets.get(path);
    if (body === undefined) return route.fulfill({ status: 404 });
    if (cloudModuleGate && /^CloudPage-.*\.js$/.test(path)) {
      await cloudModuleGate;
    }
    return route.fulfill({
      contentType: path.endsWith('.css')
        ? 'text/css'
        : 'application/javascript',
      body,
    });
  });
  const stylesheetLinks = styles
    ? [...assets.keys()]
        .filter((name) => name.endsWith('.css'))
        .map((name) => `<link rel="stylesheet" href="${assetPath}${name}">`)
        .join('')
    : '';
  await page.route(
    (url) => url.pathname === '/cloud-session-test',
    (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1">
          ${stylesheetLinks}<div id="root"></div>
          <script type="module" src="${assetPath}${entryFile}"></script>`,
      }),
  );
  await page.goto('/cloud-session-test' + hash, {
    waitUntil: 'domcontentloaded',
  });
}

async function openCloud(page: Page, hash = '') {
  await openConfiguredApp(page, hash);
  const status = page.getByRole('status');
  if (hash.startsWith('#')) {
    await expect(status).toHaveText('로그인 상태 확인 중…');
  } else {
    await expect(status).toBeVisible();
  }
}

async function databaseNames(page: Page) {
  return page.evaluate(async () =>
    (await indexedDB.databases()).map(({ name }) => name),
  );
}

async function simulateOnline(page: Page) {
  // Isolated browsers can report offline even when loopback is reachable.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'onLine', {
      value: true,
      configurable: true,
    });
  });
}

const startupMessage = '내 자금 흐름을 불러오는 중…';

async function waitForStartupCommit(
  page: Page,
  committed: () => Promise<boolean>,
) {
  // React can schedule a Suspense retry on a timer after the module resolves.
  await expect
    .poll(
      async () => {
        if (await committed()) return true;
        await page.clock.runFor(25);
        return committed();
      },
      { intervals: [50] },
    )
    .toBe(true);
}

async function waitForStartupAuth(page: Page) {
  const html = page.locator('html');
  await waitForStartupCommit(
    page,
    async () =>
      (await html.getAttribute('data-test-auth-subscribed')) === 'true',
  );
}

async function waitForStartupApp(page: Page) {
  const app = page.getByRole('region', { name: '개인 클라우드 계정' });
  // The region is mounted but empty until the initial list is ready.
  await waitForStartupCommit(page, async () => (await app.count()) === 1);
}

async function prepareStartup(page: Page, signedIn: boolean) {
  await simulateOnline(page);
  await page.addInitScript((signedIn) => {
    if (signedIn) localStorage.setItem('test-cloud-session', 'test-user');
    sessionStorage.setItem('test-hold-cloud-list', 'true');
  }, signedIn);
  const start = new Date('2025-01-01T00:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 60_000));
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
]) {
  test(`기본 진입의 로딩 표시를 모듈·인증·목록 준비 동안 유지한다 (${viewport.width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await prepareStartup(page, true);
    let releaseModule!: () => void;
    const cloudModuleGate = new Promise<void>((resolve) => {
      releaseModule = resolve;
    });
    const status = page.getByRole('status');
    const html = page.locator('html');
    const heading = page.getByRole('heading', { name: '내 자금 흐름' });
    const message = page.getByText(startupMessage, { exact: true });

    await openConfiguredApp(page, '', { cloudModuleGate, styles: true });
    const initialStatus = await status.elementHandle();
    const initialBox = await initialStatus.boundingBox();
    const initialText = await initialStatus.textContent();
    const initiallyVisible = await page
      .getByText(initialText ?? '', {
        exact: true,
      })
      .evaluate((element) => getComputedStyle(element).clipPath === 'none');
    await expect(html).not.toHaveAttribute('data-test-auth-subscribed', 'true');
    await page.clock.runFor(500);
    releaseModule();

    await waitForStartupAuth(page);
    const authText = await status.textContent();
    await page.clock.runFor(400);
    const delayedAuthText = await status.textContent();
    const authMessageVisible = await message.isVisible();
    const authBox = await status.boundingBox();
    await restoreSession(page);
    await expect(html).toHaveAttribute('data-test-cloud-list-pending', 'true');
    const listText = await status.textContent();
    const listBox = await status.boundingBox();
    const stillMounted = await initialStatus.evaluate(
      (node) => node.isConnected,
    );
    const headingWhileWaiting = await heading.count();

    await waitForStartupApp(page);
    await expect(status).toHaveText(startupMessage);
    await authEvent(page, 'test-cloud-list-ready');
    // The clock stays paused: the result must not wait on a display timer.
    await expect(heading).toBeVisible();
    await expect(status).toHaveCount(0);
    expect(initialText?.trim()).toBe('불러오는 중');
    expect(initiallyVisible).toBe(false);
    expect(authText?.trim()).toBe('불러오는 중');
    expect(delayedAuthText?.trim()).toBe(startupMessage);
    expect(authMessageVisible).toBe(true);
    expect(listText?.trim()).toBe(startupMessage);
    expect(headingWhileWaiting).toBe(0);
    expect(stillMounted).toBe(true);
    expect(initialBox).not.toBeNull();
    expect(authBox).toEqual(initialBox);
    expect(listBox).toEqual(initialBox);
  });
}

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 720, height: 800 },
  { width: 390, height: 844 },
]) {
  test(`로그인 후 개인 클라우드 로딩과 권한 확인 오류를 배치한다 (${viewport.width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await simulateOnline(page);
    await openConfiguredApp(page, '', { styles: true });
    await restoreSession(page);
    await expect(
      page.getByRole('button', { name: 'Google로 로그인' }),
    ).toBeEnabled();

    await page.evaluate(() => {
      localStorage.setItem('test-cloud-access', 'pending');
      localStorage.setItem('test-cloud-session', 'test-user');
    });
    await restoreSession(page);

    async function expectStatusLayout(elements: Locator[]) {
      const boxes = await Promise.all(
        elements.map(async (element) => {
          await expect(element).toBeVisible();
          return (await element.boundingBox())!;
        }),
      );
      const top = Math.min(...boxes.map((box) => box.y));
      const bottom = Math.max(...boxes.map((box) => box.y + box.height));
      expect.soft(top).toBeGreaterThanOrEqual(0);
      expect.soft(bottom).toBeLessThanOrEqual(viewport.height);
      for (const box of boxes) {
        expect.soft(box.x).toBeGreaterThanOrEqual(0);
        expect.soft(box.x + box.width).toBeLessThanOrEqual(viewport.width);
        if (viewport.width > 720) {
          expect
            .soft(Math.abs(box.x + box.width / 2 - viewport.width / 2))
            .toBeLessThanOrEqual(1);
        } else {
          expect.soft(box.x).toBeCloseTo(boxes[0].x, 0);
        }
      }
      if (viewport.width > 720) {
        expect
          .soft(Math.abs((top + bottom) / 2 - viewport.height / 2))
          .toBeLessThanOrEqual(1);
      } else {
        expect.soft((top + bottom) / 2).toBeLessThan(viewport.height / 2);
      }
      expect
        .soft(await page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(viewport.width);
    }

    const brand = page.getByRole('heading', { name: 'Money Flow' });
    const loading = page.getByRole('status');
    await expect(loading).toHaveText('개인 클라우드를 여는 중…');
    await expectStatusLayout([brand, loading]);

    await page.evaluate(() => {
      localStorage.setItem('test-cloud-access', 'failed');
      document.dispatchEvent(new Event('test-cloud-access'));
    });
    const alert = page.getByRole('alert');
    await expect(alert).toHaveText(
      '개인 클라우드 사용 권한을 확인할 수 없습니다. 새로고침 후 다시 시도하세요.',
    );
    await expect(loading).toHaveCount(0);
    const logout = page.getByRole('button', { name: '로그아웃' });
    await expect(logout).toBeEnabled();
    await expectStatusLayout([brand, alert, logout]);
  });
}

for (const outcome of ['ready', 'login', 'error'] as const) {
  test(`짧은 기본 진입은 지연 문구 없이 결과를 표시한다 (${outcome})`, async ({
    page,
  }) => {
    await prepareStartup(page, outcome !== 'login');
    await openConfiguredApp(page);
    const message = page.getByText(startupMessage, { exact: true });
    await waitForStartupAuth(page);
    await expect(message).toHaveCount(0);
    await restoreSession(page);

    if (outcome === 'login') {
      await expect(
        page.getByRole('button', { name: 'Google로 로그인' }),
      ).toBeEnabled();
    } else {
      await expect(page.locator('html')).toHaveAttribute(
        'data-test-cloud-list-pending',
        'true',
      );
      await waitForStartupApp(page);
      await expect(message).toHaveCount(0);
      await authEvent(
        page,
        outcome === 'ready'
          ? 'test-cloud-list-ready'
          : 'test-cloud-list-failed',
      );
      if (outcome === 'ready') {
        await expect(
          page.getByRole('heading', { name: '내 자금 흐름' }),
        ).toBeVisible();
      } else {
        // A failure before the first list is a storage startup failure.
        const alert = page.getByRole('alert');
        await expect(alert).toHaveText(
          '개인 클라우드 저장소를 준비하지 못했습니다. 새로고침 후 다시 시도하세요.',
        );
        await expect(alert).toHaveAttribute('data-cloud-stage', 'storage');
        await expect(
          page.getByRole('button', { name: '로그아웃' }),
        ).toBeEnabled();
      }
    }

    await expect(page.getByRole('status')).toHaveCount(0);
    await expect(message).toHaveCount(0);
  });
}

for (const viewport of [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 720, height: 800 },
  { width: 1440, height: 900 },
]) {
  test(`기본 진입에서 Google 로그인 배치와 버튼 접근성을 유지한다 (${viewport.width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await simulateOnline(page);
    await openConfiguredApp(page, '', { styles: true });
    await restoreSession(page);

    const brand = page.getByRole('heading', { name: 'Money Flow' });
    const login = page.getByRole('button', { name: 'Google로 로그인' });
    await expect(brand).toBeVisible();
    await expect(login).toBeEnabled();

    async function expectLoginLayout(width: number) {
      const brandBox = (await brand.boundingBox())!;
      const loginBox = (await login.boundingBox())!;
      expect(loginBox.x).toBeGreaterThanOrEqual(0);
      expect(loginBox.x + loginBox.width).toBeLessThanOrEqual(width);
      expect(
        await login.evaluate(
          (button) => button.scrollWidth <= button.clientWidth,
        ),
      ).toBe(true);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);

      for (const box of [brandBox, loginBox]) {
        expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThanOrEqual(
          1,
        );
      }
      expect(loginBox.width).toBe(Math.min(width - 32, 300));
      const gap = loginBox.y - brandBox.y - brandBox.height;
      expect(gap).toBeCloseTo(width <= 720 ? 16 : 24, 0);
      return gap;
    }

    const initialGap = await expectLoginLayout(viewport.width);
    const brandBox = (await brand.boundingBox())!;
    const loginBox = (await login.boundingBox())!;
    const groupCenterY = (brandBox.y + loginBox.y + loginBox.height) / 2;
    expect(Math.abs(groupCenterY - viewport.height / 2)).toBeLessThanOrEqual(1);
    await login.click();
    await expect(page.getByRole('status')).toHaveText(
      'Google 로그인 창에서 계속하세요.',
    );
    await authEvent(page, 'test-auth-failure', 'auth/network-request-failed');
    const alert = page.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).not.toBeEmpty();
    await expect(login).toBeEnabled();
    expect(await expectLoginLayout(viewport.width)).toBeCloseTo(initialGap, 0);
    await expect(login).toBeInViewport({ ratio: 1 });
    await login.click({ trial: true });

    if (viewport.width === 320) {
      for (const size of [
        { width: 568, height: 320 },
        { width: 320, height: 160 },
        viewport,
      ]) {
        await page.setViewportSize(size);
        expect(await expectLoginLayout(size.width)).toBeCloseTo(initialGap, 0);
        await expect(alert).toBeVisible();
        await login.click({ trial: true });
      }
    }
  });
}

test('설정된 클라우드는 시작 시 기존 로컬 흐름 DB 삭제를 요청하지 않는다', async ({
  page,
}) => {
  await seedExample(page);
  await page.evaluate(async () => {
    sessionStorage.setItem('money-flow:cloud-draft:test-user', '기존 임시본');
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('firebaseLocalStorageDb');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
    });
  });
  expect(await databaseNames(page)).toContain('money-flow');
  await page.addInitScript(() => {
    const deleteDatabase = indexedDB.deleteDatabase.bind(indexedDB);
    indexedDB.deleteDatabase = (name) => {
      if (name === 'money-flow') {
        sessionStorage.setItem('test-local-delete-requested', name);
      }
      return deleteDatabase(name);
    };
  });

  await openCloud(page, '#cloud');
  await restoreSession(page);
  await expect(
    page.getByRole('button', { name: 'Google로 로그인' }),
  ).toBeEnabled();
  expect(
    await page.evaluate(() =>
      sessionStorage.getItem('test-local-delete-requested'),
    ),
  ).toBeNull();
  expect(await databaseNames(page)).toContain('money-flow');
  expect(await databaseNames(page)).toContain('firebaseLocalStorageDb');
  expect(
    await page.evaluate(() =>
      sessionStorage.getItem('money-flow:cloud-draft:test-user'),
    ),
  ).toBe('기존 임시본');
});

test('설정된 클라우드는 로그인 후 흐름 편집을 자동 저장한다', async ({
  page,
}) => {
  await simulateOnline(page);
  await openCloud(page);
  await restoreSession(page);
  const login = page.getByRole('button', { name: 'Google로 로그인' });
  await expect(login).toBeEnabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await login.click();
  await authEvent(page, 'test-auth-success');
  await page.getByRole('button', { name: '새로 만들기' }).click();
  const title = page.locator('.workspace-title');
  await title.getByRole('button').click();
  const name = title.getByRole('textbox', { name: '현재 흐름 이름' });
  await name.fill('클라우드 자동 저장');
  await name.press('Enter');
  await expect
    .poll(() =>
      page.evaluate(() =>
        localStorage.getItem('test-cloud-documents:test-user'),
      ),
    )
    .toContain('클라우드 자동 저장');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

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
  await expect(page.getByRole('status')).toBeVisible();
  await expect(account).toHaveCount(0);
  await restoreSession(page);
  await expect(account).toBeVisible();
  await logout.click();
  await expect(logout).toBeDisabled();
  await expect(
    page.getByRole('status').filter({ hasText: '로그아웃 중…' }),
  ).toBeVisible();
  await authEvent(page, 'test-auth-success');
  await expect(login).toBeEnabled();

  await page.reload();
  await expect(page.getByRole('status')).toBeVisible();
  await restoreSession(page);
  await expect(login).toBeEnabled();
  await expect(account).toHaveCount(0);
});

test('승인된 계정만 개인 흐름을 열고 승인 취소를 반영한다', async ({
  page,
}) => {
  await openCloud(page);
  await restoreSession(page);
  const setAccess = (value: string) =>
    page.evaluate((value) => {
      localStorage.setItem('test-cloud-access', value);
      document.dispatchEvent(new Event('test-cloud-access'));
    }, value);
  const account = page.getByRole('region', { name: '개인 클라우드 계정' });
  const notice = page
    .getByRole('alert')
    .filter({ hasText: '사용 승인이 필요합니다' });
  const login = page.getByRole('button', { name: 'Google로 로그인' });
  const logout = page.getByRole('button', { name: '로그아웃' });

  await setAccess('denied');
  await login.click();
  await authEvent(page, 'test-auth-success');
  await expect(notice).toBeVisible();
  await expect(account).toHaveCount(0);

  await setAccess('approved');
  await expect(account).toBeVisible();
  await expect(notice).toHaveCount(0);
  await setAccess('denied');
  await expect(notice).toBeVisible();
  await expect(account).toHaveCount(0);

  await logout.click();
  await authEvent(page, 'test-auth-success');
  await expect(login).toBeVisible();
});

type StartupScenario = {
  name: string;
  access?: string;
  storage?: string;
  blockModule?: boolean;
  stage?: 'module' | 'access-check' | 'storage';
  code?: string;
};

for (const scenario of [
  { name: 'approved' },
  { name: 'denied', access: 'denied' },
  { name: 'access-error', access: 'failed', stage: 'access-check' },
  {
    name: 'firebase-error',
    access: 'firebase-failed',
    stage: 'access-check',
    code: 'permission-denied',
  },
  { name: 'subscribe-throw', access: 'throw', stage: 'access-check' },
  {
    name: 'storage-error',
    storage: 'failed',
    stage: 'storage',
    code: 'failed-precondition',
  },
  {
    name: 'list-error',
    storage: 'list-failed',
    stage: 'storage',
    code: 'permission-denied',
  },
  { name: 'shared-error', storage: 'shared-failed' },
  { name: 'module-error', blockModule: true, stage: 'module' },
] satisfies StartupScenario[]) {
  test(`개인 클라우드 시작 실패 단계를 구분해 안내한다 (${scenario.name})`, async ({
    page,
  }) => {
    const logs: string[] = [];
    page.on('console', (message) => logs.push(message.text()));
    await simulateOnline(page);
    await page.addInitScript((scenario) => {
      localStorage.setItem('test-cloud-session', 'test-user');
      if (scenario.access) {
        localStorage.setItem('test-cloud-access', scenario.access);
      }
      if (scenario.storage) {
        localStorage.setItem('test-cloud-storage', scenario.storage);
      }
    }, scenario);
    await openConfiguredApp(page);
    if (scenario.blockModule) {
      const cloudModule = [...assets].find(
        ([name, code]) =>
          !name.startsWith('CloudPage-') && code.includes('test-cloud-access'),
      )?.[0];
      expect(cloudModule).toBeTruthy();
      await page.route(`**${assetPath}${cloudModule}`, (route) =>
        route.fulfill({ status: 404 }),
      );
    }
    await restoreSession(page);

    const account = page.getByRole('region', { name: '개인 클라우드 계정' });
    const alert = page.getByRole('alert');
    if (scenario.name === 'approved') {
      await expect(account).toBeVisible();
      await expect(alert).toHaveCount(0);
      return;
    }
    if (scenario.name === 'shared-error') {
      // A failed shared flow is reported in the app, not as a startup failure.
      await expect(account).toBeVisible();
      await expect(page.locator('[data-cloud-stage]')).toHaveCount(0);
      await expect(
        page.getByRole('heading', { name: '내 자금 흐름' }),
      ).toBeVisible();
      return;
    }
    await expect(account).toHaveCount(0);
    if (!scenario.stage) {
      await expect(alert).toHaveText(
        '이 계정은 개인 클라우드 사용 승인이 필요합니다.',
      );
      await expect(alert).not.toHaveAttribute('data-cloud-stage');
    } else {
      const messages = {
        module:
          '개인 클라우드 기능을 불러오지 못했습니다. 새로고침 후 다시 시도하세요.',
        'access-check':
          '개인 클라우드 사용 권한을 확인할 수 없습니다. 새로고침 후 다시 시도하세요.',
        storage:
          '개인 클라우드 저장소를 준비하지 못했습니다. 새로고침 후 다시 시도하세요.',
      };
      await expect(alert).toHaveAttribute('data-cloud-stage', scenario.stage);
      if (scenario.code) {
        await expect(alert).toHaveAttribute(
          'data-firebase-code',
          scenario.code,
        );
        await expect(alert).toHaveText(
          `${messages[scenario.stage]} (오류 코드: ${scenario.code})`,
        );
      } else {
        await expect(alert).not.toHaveAttribute('data-firebase-code');
        await expect(alert).toHaveText(messages[scenario.stage]);
      }
      await expect
        .poll(() =>
          logs.some((text) =>
            text.includes('Money Flow personal cloud failed'),
          ),
        )
        .toBe(true);
    }
    await expect(page.getByRole('button', { name: '로그아웃' })).toBeEnabled();

    const shown = [await page.locator('main').innerText(), ...logs].join('\n');
    for (const secret of [
      'test-user',
      'test@example.test',
      'cloudAccess/',
      'users/',
    ]) {
      expect(shown).not.toContain(secret);
    }
  });
}

test('공유 흐름의 읽기 전용과 편집 권한에 맞춰 도구를 표시한다', async ({
  page,
}) => {
  await openCloud(page);
  await page.evaluate((diagram) => {
    localStorage.setItem(
      'test-cloud-documents:test-user',
      JSON.stringify([
        {
          diagram: { ...diagram, name: '공유 읽기' },
          key: `first/${diagram.id}`,
          role: 'viewer',
          revision: 1,
          fit: false,
        },
        {
          diagram: { ...diagram, name: '공유 편집' },
          key: `second/${diagram.id}`,
          role: 'editor',
          revision: 1,
          fit: false,
        },
      ]),
    );
  }, example);
  await restoreSession(page);
  await page.getByRole('button', { name: 'Google로 로그인' }).click();
  await authEvent(page, 'test-auth-success');

  await page.getByRole('button', { name: /공유 읽기/ }).click();
  await expect(page.getByRole('main', { name: '공유 읽기' })).toBeVisible();
  await expect(
    page.getByRole('button', { name: '노드 추가', exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: '공유', exact: true }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: '내 자금 흐름', exact: true }).click();
  await expect(
    page.getByRole('button', { name: '삭제', exact: true }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: /공유 편집/ }).click();

  await expect(page.getByRole('main', { name: '공유 편집' })).toBeVisible();
  await expect(
    page.getByRole('button', { name: '공유', exact: true }),
  ).toHaveCount(0);
  await addNode(page, '수입');
  await expect(page.locator('.react-flow__node-money')).toHaveCount(
    example.nodes.length + 1,
  );
  await page.getByRole('button', { name: '내 자금 흐름', exact: true }).click();
  await expect(
    page.getByRole('button', { name: '삭제', exact: true }),
  ).toHaveCount(0);
});

test('소유자가 이메일 초대를 만들고 역할을 변경한 뒤 취소한다', async ({
  page,
}) => {
  await openCloud(page);
  await restoreSession(page);
  await page.getByRole('button', { name: 'Google로 로그인' }).click();
  await authEvent(page, 'test-auth-success');
  await page.getByRole('button', { name: '새로 만들기' }).click();
  await page.getByRole('button', { name: '내 자금 흐름', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '내 자금 흐름' });
  const header = dialog.locator('.library-top');
  await expect(
    header.getByRole('heading', { name: '내 자금 흐름' }),
  ).toBeVisible();
  await expect(header.getByRole('button', { name: '로그아웃' })).toBeVisible();
  const layout = dialog.locator('button, h3').filter({
    hasText:
      /^(로그아웃|현재 흐름 관리|사용자 초대|클라우드 저장 목록|새로 만들기|JSON 가져오기)$/,
  });
  await expect(layout).toHaveText([
    '로그아웃',
    '클라우드 저장 목록',
    '현재 흐름 관리',
    '사용자 초대',
    '새로 만들기',
    'JSON 가져오기',
  ]);
  await expect(
    dialog.getByText(/같은 Google 계정으로 로그인하면|클라우드에 저장됨/),
  ).toHaveCount(0);
  await dialog.getByLabel('Google 계정 이메일').fill('invite@example.test');
  await dialog.getByRole('button', { name: '초대 만들기' }).click();
  await expect(
    dialog.getByText('invite@example.test · 수락 대기'),
  ).toBeVisible();
  const link = dialog.getByLabel('invite@example.test 초대 링크');
  await expect(link).toHaveValue(/#invite=test-user\/[^/]+\/[0-9a-f-]{36}$/);
  expect(await link.inputValue()).not.toContain('invite@example.test');
  const roles = dialog.getByRole('group', { name: 'invite@example.test 역할' });
  const viewerRole = roles.getByRole('radio', { name: '열람자' });
  await expect(viewerRole).toBeChecked();
  await viewerRole.press('ArrowRight');
  await expect(roles.getByRole('radio', { name: '편집자' })).toBeChecked();
  await dialog.getByRole('button', { name: '초대 취소' }).click();
  await expect(link).toHaveCount(0);
});

for (const width of [390, 1280]) {
  test(`로그아웃 실패 안내를 팝업 제목 줄 아래에 표시한다 (${width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openConfiguredApp(page, '', { styles: true });
    await restoreSession(page);
    await page.getByRole('button', { name: 'Google로 로그인' }).click();
    await authEvent(page, 'test-auth-success');
    await page.getByRole('button', { name: '새로 만들기' }).click();
    await page
      .getByRole('button', { name: '내 자금 흐름', exact: true })
      .click();
    const dialog = page.getByRole('dialog', { name: '내 자금 흐름' });
    const header = dialog.locator('.library-top');
    const logout = header.getByRole('button', { name: '로그아웃' });
    await expect(logout).toBeEnabled();
    const before = (await header.boundingBox())!;
    await logout.click();
    await expect(dialog.getByText('로그아웃 중…')).toBeVisible();
    await authEvent(page, 'test-auth-failure', 'auth/network-request-failed');
    const alert = dialog
      .getByRole('alert')
      .filter({ hasText: '로그아웃에 실패했습니다' });
    await expect(alert).toBeVisible();
    await expect(logout).toBeEnabled();
    const after = (await header.boundingBox())!;
    const feedback = (await alert.boundingBox())!;
    expect(after.height).toBe(before.height);
    expect(feedback.y).toBeGreaterThanOrEqual(after.y + after.height);
    expect(feedback.width).toBeCloseTo(after.width);
  });
}

test('로그인 전의 초대 링크가 수락 화면까지 유지된다', async ({ page }) => {
  await openCloud(page);
  const token = '2952cff9-aba7-42a3-80b7-1eb992df6a88';
  await page.evaluate(
    ({ diagram, token }) => {
      localStorage.setItem(
        'test-invitations:' + diagram.id,
        JSON.stringify([{ email: 'test@example.test', token, role: 'viewer' }]),
      );
      localStorage.setItem(
        'test-cloud-documents:test-user',
        JSON.stringify([
          {
            diagram,
            key: 'owner/' + diagram.id,
            role: 'viewer',
            revision: 1,
            fit: false,
          },
        ]),
      );
      location.hash = 'invite=owner/' + diagram.id + '/' + token;
    },
    { diagram: example, token },
  );
  await restoreSession(page);
  await expect(page.getByRole('heading', { name: '흐름 초대' })).toBeVisible();
  await page.getByRole('button', { name: 'Google로 로그인' }).click();
  await authEvent(page, 'test-auth-success');
  await expect(page).toHaveURL(/#invite=/);
  await page.getByRole('button', { name: '초대 수락' }).click();
  await expect(page.getByRole('main', { name: example.name })).toBeVisible();
  await expect(
    page.getByRole('button', { name: '노드 추가', exact: true }),
  ).toHaveCount(0);
});

test('소유자의 공유 링크는 문서 식별자만 담고 같은 흐름을 연다', async ({
  page,
}) => {
  await openCloud(page);
  await restoreSession(page);
  await page.getByRole('button', { name: 'Google로 로그인' }).click();
  await authEvent(page, 'test-auth-success');
  await page.getByRole('button', { name: '새로 만들기' }).click();
  await page.getByRole('button', { name: '공유', exact: true }).click();
  await page.getByRole('button', { name: '공유 링크 만들기' }).click();
  const address = page.getByLabel('읽기 전용 주소');
  await expect(address).toHaveValue(/#d=test-user\/[0-9a-f-]{36}$/);
  await page.goto(await address.inputValue());
  await restoreSession(page);
  await expect(
    page.getByRole('heading', { name: '새 자금 흐름' }),
  ).toBeVisible();
});

async function seedViewerFlow(page: Page, name: string, revision = 1) {
  await page.evaluate(
    ({ diagram, revision }) => {
      localStorage.setItem(
        'test-cloud-documents:test-user',
        JSON.stringify([
          {
            diagram,
            key: 'owner/' + diagram.id,
            role: 'viewer',
            revision,
            fit: false,
          },
        ]),
      );
    },
    { diagram: { ...example, name }, revision },
  );
}

const protectedHash = '#d=owner/' + encodeURIComponent(example.id);

test('로그인 전에 연 링크로 모바일 Viewer가 상세와 최신 저장본을 열람한다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openCloud(page, protectedHash);
  await seedViewerFlow(page, example.name);
  await restoreSession(page);
  const heading = page.getByRole('heading', {
    name: example.name,
    exact: true,
  });
  await expect(heading).toHaveCount(0);
  await page.getByRole('button', { name: 'Google로 로그인' }).click();
  await authEvent(page, 'test-auth-success');
  await expect(heading).toBeVisible();
  const address = page.url();
  expect(new URL(address).hash).toBe(protectedHash);
  await expect(page.getByText('Money Flow · 읽기 전용')).toBeVisible();
  await expect(
    page.getByRole('button', { name: '노드 추가', exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: '내 다이어그램으로 복사' }),
  ).toHaveCount(0);
  const picker = page.getByLabel('항목 찾기');
  const details = page.getByRole('region', { name: '선택 상세' });
  await picker.selectOption('0');
  await expect(details).toContainText(example.nodes[0].name);
  await picker.selectOption(String(example.nodes.length));
  await expect(details).toContainText(exactAmount(example.edges[0]));

  const latest = '최신 공유 흐름';
  await seedViewerFlow(page, latest, 2);
  await page.reload();
  await restoreSession(page);
  await expect(page.getByRole('heading', { name: latest })).toBeVisible();
  await expect(page).toHaveURL(address);
  await page.getByRole('button', { name: '로그아웃' }).click();
  await authEvent(page, 'test-auth-success');
  await expect(
    page.getByRole('button', { name: 'Google로 로그인' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: latest })).toHaveCount(0);
  await expect(page).toHaveURL(address);
});

test('열린 공유 링크에서 접근 권한이 회수되면 흐름을 숨긴다', async ({
  page,
}) => {
  await openCloud(page, protectedHash);
  await seedViewerFlow(page, example.name);
  await restoreSession(page);
  await page.getByRole('button', { name: 'Google로 로그인' }).click();
  await authEvent(page, 'test-auth-success');
  const heading = page.getByRole('heading', {
    name: example.name,
    exact: true,
  });
  const canvas = page.locator('.react-flow');
  await expect(heading).toBeVisible();
  await expect(canvas).toBeVisible();

  await page.evaluate(() => {
    const key = 'test-cloud-documents:test-user';
    const oldValue = localStorage.getItem(key);
    localStorage.removeItem(key);
    window.dispatchEvent(new StorageEvent('storage', { key, oldValue }));
  });
  await expect(heading).toHaveCount(0);
  await expect(canvas).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveText(
    '이 흐름을 열 수 있는 권한이 없습니다.',
  );
  expect(new URL(page.url()).hash).toBe(protectedHash);
});

for (const withoutApproval of [true, false]) {
  test(`링크를 알아도 ${withoutApproval ? 'UID 승인' : '문서 권한'}이 없으면 조회할 수 없다`, async ({
    page,
  }) => {
    await openCloud(page, protectedHash);
    if (withoutApproval) {
      await seedViewerFlow(page, example.name);
      await page.evaluate(() =>
        localStorage.setItem('test-cloud-access', 'denied'),
      );
    }
    await restoreSession(page);
    await page.getByRole('button', { name: 'Google로 로그인' }).click();
    await authEvent(page, 'test-auth-success');
    await expect(page.getByRole('alert')).toHaveText(
      withoutApproval
        ? '이 계정은 개인 클라우드 사용 승인이 필요합니다.'
        : '이 흐름을 열 수 있는 권한이 없습니다.',
    );
    expect(new URL(page.url()).hash).toBe(protectedHash);
    await expect(page.getByRole('heading', { name: example.name })).toHaveCount(
      0,
    );
    await expect(page.locator('.react-flow')).toHaveCount(0);
  });
}

test('잘못된 클라우드 링크는 조회 화면 대신 링크 오류를 안내한다', async ({
  page,
}) => {
  await openCloud(page);
  await page.evaluate(() => {
    location.hash = 'd=owner/%2F';
  });
  await expect(page.getByRole('alert')).toHaveText(
    '공유 링크 형식이 올바르지 않습니다.',
  );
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

test('예전 로컬 편집 주소로도 로그인과 UID 승인을 우회할 수 없다', async ({
  page,
}) => {
  await openCloud(page, '?mode=local');
  await restoreSession(page);
  await expect(
    page.getByRole('link', { name: '로그인 없이 편집' }),
  ).toHaveCount(0);
  await page.evaluate(() =>
    localStorage.setItem('test-cloud-access', 'denied'),
  );
  await page.getByRole('button', { name: 'Google로 로그인' }).click();
  await authEvent(page, 'test-auth-success');
  await expect(page.getByRole('alert')).toHaveText(
    '이 계정은 개인 클라우드 사용 승인이 필요합니다.',
  );
  await expect(page.getByRole('button', { name: '새로 만들기' })).toHaveCount(
    0,
  );
});

test('로그인 직후 새로 만들기와 저장된 자금 흐름을 바로 선택한다', async ({
  page,
}) => {
  await simulateOnline(page);
  await openCloud(page);
  const html = await (await page.request.get('/')).text();
  const stylesheet = html.match(/rel="stylesheet"[^>]*href="([^"]+)"/)?.[1];
  if (!stylesheet) throw new Error('App stylesheet is missing.');
  await page.addStyleTag({ url: stylesheet });
  await restoreSession(page);
  const create = page.getByRole('button', { name: '새로 만들기', exact: true });
  await expect(create).toHaveCount(0);
  await page.getByRole('button', { name: 'Google로 로그인' }).click();
  await authEvent(page, 'test-auth-success');
  const heading = page.getByRole('heading', { name: '내 자금 흐름' });
  await expect(heading).toBeVisible();
  await expect(page.getByText('저장된 자금 흐름이 없습니다.')).toBeVisible();
  await expect(
    page.getByRole('button', { name: '클라우드에서 편집' }),
  ).toHaveCount(0);

  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    await expect(heading).toBeInViewport();
    await expect(create).toBeInViewport();
    const bounds = await heading.boundingBox();
    const action = await create.boundingBox();
    expect(Math.abs(bounds!.y - action!.y)).toBeLessThan(24);
    const size = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      height: document.documentElement.scrollHeight,
    }));
    expect(size.width).toBeLessThanOrEqual(viewport.width);
    expect(size.height).toBeLessThanOrEqual(viewport.height);
  }

  await page.evaluate(() => {
    const key = 'test-cloud-documents:test-user';
    localStorage.setItem(key, 'invalid JSON');
    window.dispatchEvent(new StorageEvent('storage', { key }));
  });
  await expect(page.getByRole('alert')).toContainText(
    '클라우드 작업을 완료할 수 없습니다.',
  );
  await expect(page.getByText('저장된 자금 흐름이 없습니다.')).toHaveCount(0);
  await expect(page.getByRole('alert')).not.toContainText('Unexpected token');
  await expect(page.getByRole('button', { name: '다시 열기' })).toHaveCount(0);
  await expect(create).toBeDisabled();
  await page.evaluate(() =>
    localStorage.removeItem('test-cloud-documents:test-user'),
  );
  await page.getByRole('button', { name: '연결 다시 시도' }).click();
  await expect(page.getByText('저장된 자금 흐름이 없습니다.')).toBeVisible();

  await create.click();
  await expect(page.getByRole('main', { name: '새 자금 흐름' })).toBeVisible();
  await page.evaluate((diagram) => {
    const rows = ['월 생활비', '저축 계획'].map((name, index) => ({
      diagram: { ...diagram, id: crypto.randomUUID(), name },
      revision: 1,
      fit: false,
      role: index ? 'viewer' : 'owner',
    }));
    localStorage.setItem(
      'test-cloud-documents:test-user',
      JSON.stringify(rows),
    );
  }, example);
  await page.reload();
  await restoreSession(page);
  await expect(page.getByRole('button', { name: /월 생활비/ })).toBeVisible();
  const savings = page.getByRole('button', { name: /저축 계획.*읽기 전용/ });
  await expect(savings).toBeVisible();
  await savings.click();
  await expect(page.getByRole('main', { name: '저축 계획' })).toBeVisible();
  await expect(
    page.getByRole('button', { name: '편집 도구 열기' }),
  ).toHaveCount(0);
});

test('내 자금 흐름 카드에서 저장된 썸네일, 생성된 썸네일, 빈 흐름 아이콘을 표시한다', async ({
  page,
}) => {
  await simulateOnline(page);
  await page.addInitScript(() => {
    const toBlob = HTMLCanvasElement.prototype.toBlob;
    let renders = 0;
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      document.documentElement.dataset.testPngRenders = String(++renders);
      toBlob.apply(this, args);
    };
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await openCloud(page);
  const html = await (await page.request.get('/')).text();
  const stylesheet = html.match(/rel="stylesheet"[^>]*href="([^"]+)"/)?.[1];
  if (!stylesheet) throw new Error('App stylesheet is missing.');
  await page.addStyleTag({ url: stylesheet });
  await page.evaluate((diagram) => {
    const canvas = document.createElement('canvas');
    canvas.width = 48;
    canvas.height = 24;
    canvas.getContext('2d')!.fillRect(3, 3, 20, 10);
    const rows = [
      { name: '미리보기 예산', role: 'owner', thumbnail: canvas.toDataURL() },
      { name: '이전 예산', role: 'viewer' },
      {
        name: '손상된 미리보기',
        role: 'editor',
        thumbnail: 'data:image/png;base64,iVBORw0KGgo=',
      },
      { name: '빈 흐름', role: 'owner', empty: true },
    ].map(({ name, role, thumbnail, empty }) => ({
      diagram: {
        ...diagram,
        ...(empty ? { nodes: [], edges: [], groups: [] } : {}),
        id: crypto.randomUUID(),
        name,
      },
      revision: 1,
      fit: false,
      role,
      thumbnail,
    }));
    localStorage.setItem(
      'test-cloud-documents:test-user',
      JSON.stringify(rows),
    );
  }, example);
  await restoreSession(page);
  await page.getByRole('button', { name: 'Google로 로그인' }).click();
  await authEvent(page, 'test-auth-success');
  await expect(
    page.getByRole('heading', { name: '내 자금 흐름' }),
  ).toBeVisible();

  const preview = page.getByRole('button', { name: /미리보기 예산/ });
  const legacy = page.getByRole('button', { name: /이전 예산.*읽기 전용/ });
  const corrupt = page.getByRole('button', {
    name: /손상된 미리보기.*편집 가능/,
  });
  await expect(preview.locator('img')).toHaveJSProperty('naturalWidth', 48);
  await expect(preview.locator('time')).toHaveAttribute(
    'datetime',
    example.updatedAt,
  );
  for (const card of [legacy, corrupt]) {
    await expect
      .poll(() =>
        card
          .locator('img')
          .evaluate((img: HTMLImageElement) => img.naturalWidth),
      )
      .toBeGreaterThan(0);
  }
  await expect(
    page
      .getByRole('button', { name: /빈 흐름/ })
      .getByTestId('flow-thumbnail-placeholder'),
  ).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute(
    'data-test-png-renders',
    '2',
  );

  const desktopPreview = (await preview.boundingBox())!;
  const desktopLegacy = (await legacy.boundingBox())!;
  expect(desktopLegacy.y).toBe(desktopPreview.y);
  expect(desktopLegacy.x).toBeGreaterThan(desktopPreview.x);

  await page.setViewportSize({ width: 390, height: 844 });
  const mobilePreview = (await preview.boundingBox())!;
  const mobileLegacy = (await legacy.boundingBox())!;
  expect(mobileLegacy.x).toBe(mobilePreview.x);
  expect(mobileLegacy.y).toBeGreaterThanOrEqual(
    mobilePreview.y + mobilePreview.height,
  );
  expect(mobileLegacy.x + mobileLegacy.width).toBeLessThanOrEqual(390);

  await preview.focus();
  await page.keyboard.press('Tab');
  await expect(legacy).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main', { name: '이전 예산' })).toBeVisible();
});

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test(`별도 세션의 ${viewport.width}×${viewport.height} 목록에서 쓰기 없이 미리보기를 생성한다`, async ({
    page,
    browser,
  }) => {
    const key = 'test-cloud-documents:test-user';
    await simulateOnline(page);
    await page.addInitScript(() => {
      HTMLCanvasElement.prototype.toBlob = (callback) => callback(null);
    });
    await openCloud(page);
    await restoreSession(page);
    await page.getByRole('button', { name: 'Google로 로그인' }).click();
    await authEvent(page, 'test-auth-success');
    await page.getByRole('button', { name: '새로 만들기' }).click();
    await addNode(page, '수입');
    const readRows = () =>
      page.evaluate((key) => localStorage.getItem(key) ?? '[]', key);
    await expect
      .poll(async () => JSON.parse(await readRows())[0]?.diagram.nodes.length)
      .toBe(1);
    const saved = await readRows();
    expect(JSON.parse(saved)[0].thumbnail).toBeUndefined();

    const readerContext = await browser.newContext({ viewport });
    try {
      const reader = await readerContext.newPage();
      await simulateOnline(reader);
      await reader.addInitScript(
        ({ key, saved }) => {
          // The cloud fixture stores documents per browser context; copy only
          // the server rows, not the first device's auth or editor state.
          localStorage.setItem(key, saved);
          const toBlob = HTMLCanvasElement.prototype.toBlob;
          let renders = 0;
          HTMLCanvasElement.prototype.toBlob = function (...args) {
            document.documentElement.dataset.testPngRenders = String(++renders);
            if (renders === 1) {
              document.addEventListener(
                'test-release-preview',
                () => toBlob.apply(this, args),
                { once: true },
              );
            } else {
              toBlob.apply(this, args);
            }
          };
        },
        { key, saved },
      );
      await openCloud(reader);
      await restoreSession(reader);
      await reader.getByRole('button', { name: 'Google로 로그인' }).click();
      await authEvent(reader, 'test-auth-success');
      const card = reader.getByRole('button', { name: /새 자금 흐름/ });
      await expect(
        card.getByTestId('flow-thumbnail-placeholder'),
      ).toBeVisible();
      await expect(card).toBeEnabled();
      await expect(reader.locator('html')).toHaveAttribute(
        'data-test-png-renders',
        '1',
      );
      await reader.evaluate(() =>
        document.dispatchEvent(new Event('test-release-preview')),
      );
      await expect
        .poll(() =>
          card
            .locator('img')
            .evaluate((img: HTMLImageElement) => img.naturalWidth),
        )
        .toBeGreaterThan(0);
      expect(
        await reader.evaluate((key) => localStorage.getItem(key), key),
      ).toBe(saved);

      const previousImage = await card.locator('img').getAttribute('src');
      const revised = await reader.evaluate(
        ({ key, diagram }) => {
          const [row] = JSON.parse(localStorage.getItem(key) ?? '[]');
          row.revision += 1;
          row.diagram = {
            ...diagram,
            id: row.diagram.id,
            name: '다른 기기에서 갱신',
          };
          const json = JSON.stringify([row]);
          localStorage.setItem(key, json);
          window.dispatchEvent(new StorageEvent('storage', { key }));
          return json;
        },
        { key, diagram: example },
      );
      const updated = reader.getByRole('button', {
        name: /다른 기기에서 갱신/,
      });
      await expect(updated.locator('img')).toHaveAttribute(
        'src',
        /^data:image\/png;base64,/,
      );
      await expect(updated.locator('img')).not.toHaveAttribute(
        'src',
        previousImage!,
      );
      await expect(reader.locator('html')).toHaveAttribute(
        'data-test-png-renders',
        '2',
      );
      expect(
        await reader.evaluate((key) => localStorage.getItem(key), key),
      ).toBe(revised);
    } finally {
      await readerContext.close();
    }
  });
}

test('클라우드 저장으로 PNG 썸네일을 갱신하고 렌더링 실패에도 본문을 저장한다', async ({
  page,
}) => {
  await simulateOnline(page);
  await openCloud(page);
  await restoreSession(page);
  await page.getByRole('button', { name: 'Google로 로그인' }).click();
  await authEvent(page, 'test-auth-success');
  await page.getByRole('button', { name: '새로 만들기' }).click();
  const editor = page.getByRole('main', { name: '새 자금 흐름' });
  await expect(editor).toBeVisible();
  const saved = () =>
    page.evaluate(() => {
      const [row] = JSON.parse(
        localStorage.getItem('test-cloud-documents:test-user') ?? '[]',
      );
      return row
        ? { count: row.diagram.nodes.length, thumbnail: row.thumbnail ?? null }
        : null;
    });
  const initial = (await saved())?.thumbnail;
  await page.evaluate(() => {
    const toBlob = HTMLCanvasElement.prototype.toBlob;
    const sizes: number[] = [];
    HTMLCanvasElement.prototype.toBlob = function (callback, ...args) {
      sizes.push(Math.max(this.width, this.height));
      document.documentElement.dataset.testPngSizes = JSON.stringify(sizes);
      if (sizes.length === 1) {
        callback(
          new Blob([new Uint8Array(48 * 1024 + 1)], { type: 'image/png' }),
        );
      } else {
        toBlob.call(this, callback, ...args);
      }
    };
  });
  await addNode(page, '수입');
  await expect.poll(saved).toMatchObject({
    count: 1,
    thumbnail: expect.stringMatching(/^data:image\/png;base64,/),
  });
  const sizes = JSON.parse(
    (await page.locator('html').getAttribute('data-test-png-sizes')) ?? '[]',
  );
  expect(sizes).toHaveLength(2);
  expect(sizes[1]).toBeLessThan(sizes[0]);
  const first = (await saved())!.thumbnail;
  expect(first).not.toBe(initial);
  await page.reload();
  await restoreSession(page);
  const card = page.getByRole('button', { name: /새 자금 흐름/ });
  await expect(card.locator('img')).toHaveAttribute('src', first);
  await card.click();

  await page.evaluate(() => {
    HTMLCanvasElement.prototype.toBlob = (callback) => callback(null);
  });
  await addNode(page, '수입');
  await expect.poll(saved).toEqual({ count: 2, thumbnail: null });
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.toBlob = (callback) => {
      document.documentElement.dataset.testPngFailed = 'true';
      callback(null);
    };
  });
  await page.reload();
  await restoreSession(page);
  await expect(page.locator('html')).toHaveAttribute(
    'data-test-png-failed',
    'true',
  );
  await expect(card.getByTestId('flow-thumbnail-placeholder')).toBeVisible();
  await card.click();
  await expect(editor.locator('.react-flow__node')).toHaveCount(2);
});

test('공개 스냅샷은 로그인 없이 읽을 수 있고 승인된 계정만 복사할 수 있다', async ({
  page,
}) => {
  await openCloud(page);
  const shareUrl = await encodeShare(example, page.url());
  await page.goto(shareUrl);
  await restoreSession(page);
  await expect(page.getByRole('heading', { name: example.name })).toBeVisible();
  await expect(
    page.getByRole('link', { name: '로컬 모드로 열기' }),
  ).toHaveCount(0);
  const copy = page.getByRole('button', { name: '내 다이어그램으로 복사' });
  await expect(copy).toHaveCount(0);
  const login = page.getByRole('button', { name: 'Google로 로그인' });
  await login.click();
  await authEvent(page, 'test-auth-failure', 'auth/popup-closed-by-user');
  await expect(
    page.getByRole('status').filter({ hasText: '취소' }),
  ).toBeVisible();
  await expect(page).toHaveURL(shareUrl);
  await login.click();
  await authEvent(page, 'test-auth-success');
  await expect(copy).toBeEnabled();
  await expect(page).toHaveURL(shareUrl);
  await copy.click();
  await expect(page.getByRole('main', { name: example.name })).toBeVisible();
});

test('오프라인 편집은 임시 저장되고 연결이 돌아오면 클라우드에 저장된다', async ({
  page,
}) => {
  await openCloud(page);
  await restoreSession(page);
  await page.getByRole('button', { name: 'Google로 로그인' }).click();
  await authEvent(page, 'test-auth-success');
  await page.getByRole('button', { name: '새로 만들기' }).click();
  await expect(page.getByRole('main', { name: '새 자금 흐름' })).toBeVisible();
  async function connection(online: boolean) {
    await page.evaluate((online) => {
      Object.defineProperty(navigator, 'onLine', {
        value: online,
        configurable: true,
      });
      window.dispatchEvent(new Event(online ? 'online' : 'offline'));
    }, online);
  }
  await connection(false);
  await expect(
    page
      .getByText('오프라인 · 변경사항은 연결 후 동기화됩니다.', { exact: true })
      .first(),
  ).toBeVisible();
  const title = page.locator('.workspace-title');
  for (const name of ['임시 이름', '오프라인에서 수정']) {
    await title.getByRole('button').click();
    await title.getByRole('textbox').fill(name);
    await title.getByRole('textbox').press('Enter');
  }
  await expect
    .poll(() =>
      page.evaluate(() =>
        sessionStorage.getItem('money-flow:cloud-draft:test-user'),
      ),
    )
    .toContain('오프라인에서 수정');
  expect(
    await page.evaluate(() =>
      localStorage.getItem('test-cloud-documents:test-user'),
    ),
  ).not.toContain('오프라인에서 수정');
  await connection(true);
  await expect
    .poll(() =>
      page.evaluate(() =>
        localStorage.getItem('test-cloud-documents:test-user'),
      ),
    )
    .toContain('오프라인에서 수정');
  await expect
    .poll(() =>
      page.evaluate(() =>
        sessionStorage.getItem('money-flow:cloud-draft:test-user'),
      ),
    )
    .toBeNull();
  const rows = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('test-cloud-documents:test-user') ?? '[]'),
  );
  expect(rows[0].revision).toBe(2);
});

test('재연결 시 다른 기기의 저장본을 덮어쓰지 않고 임시본을 보존한다', async ({
  page,
}) => {
  await openCloud(page);
  await restoreSession(page);
  await page.getByRole('button', { name: 'Google로 로그인' }).click();
  await authEvent(page, 'test-auth-success');
  await page.getByRole('button', { name: '새로 만들기' }).click();
  await expect(page.getByRole('main', { name: '새 자금 흐름' })).toBeVisible();

  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', {
      value: false,
      configurable: true,
    });
    window.dispatchEvent(new Event('offline'));
  });
  const title = page.locator('.workspace-title');
  await title.getByRole('button').click();
  await title.getByRole('textbox').fill('이 기기의 오프라인 수정');
  await title.getByRole('textbox').press('Enter');
  const draft = () =>
    page.evaluate(() =>
      sessionStorage.getItem('money-flow:cloud-draft:test-user'),
    );
  await expect.poll(draft).toContain('이 기기의 오프라인 수정');

  const server = await page.evaluate(() => {
    const key = 'test-cloud-documents:test-user';
    const [row] = JSON.parse(localStorage.getItem(key) ?? '[]');
    const rows = JSON.stringify([
      {
        ...row,
        revision: row.revision + 1,
        diagram: { ...row.diagram, name: '다른 기기에서 저장한 수정' },
      },
    ]);
    localStorage.setItem(key, rows);
    Object.defineProperty(navigator, 'onLine', {
      value: true,
      configurable: true,
    });
    window.dispatchEvent(new Event('online'));
    return rows;
  });

  await expect(
    page.getByText('자동 저장 일시 중지', { exact: true }).first(),
  ).toBeVisible();
  await expect(title.getByRole('button')).toHaveText('이 기기의 오프라인 수정');
  expect(await draft()).toContain('이 기기의 오프라인 수정');
  expect(
    await page.evaluate(() =>
      localStorage.getItem('test-cloud-documents:test-user'),
    ),
  ).toBe(server);
});
