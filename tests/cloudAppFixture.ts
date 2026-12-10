import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { build, normalizePath } from 'vite';
import tailwindcss from '@tailwindcss/vite';

let entryFile: string;
let storageChunk: string | undefined;
export const assets = new Map<string, string>();
export const assetPath = '/cloud-session-assets/';

let bundle: Promise<void> | undefined;

async function buildFixture() {
  const file = (path: string) => fileURLToPath(new URL(path, import.meta.url));
  const storageFixture = normalizePath(file('./cloudStorageFixture.ts'));
  const result = await build({
    configFile: false,
    plugins: [tailwindcss()],
    envFile: false,
    logLevel: 'error',
    esbuild: { jsx: 'automatic' },
    resolve: {
      alias: {
        'firebase/auth': file('./cloudAuthFixture.ts'),
        '../../lib/storage/cloud': storageFixture,
        '../../lib/storage/serviceUsers': file('./serviceUsersFixture.ts'),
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
      if (file.isDynamicEntry && file.facadeModuleId === storageFixture) {
        storageChunk = file.fileName;
      }
    } else if (typeof file.source === 'string') {
      assets.set(file.fileName, file.source);
    }
  }
  if (!entryFile) {
    throw new Error('Cloud authentication test bundle is missing.');
  }
}

export async function authEvent(page: Page, event: string, errorCode?: string) {
  await page.evaluate(
    ({ event, errorCode }) => {
      document.dispatchEvent(new CustomEvent(event, { detail: errorCode }));
    },
    { event, errorCode },
  );
}

export async function restoreSession(page: Page) {
  await expect(page.locator('html')).toHaveAttribute(
    'data-test-auth-subscribed',
    'true',
  );
  await authEvent(page, 'test-auth-restore');
}

export async function simulateOnline(page: Page) {
  // The in-browser cloud fixture works even when Chromium only has loopback.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'onLine', {
      value: true,
      configurable: true,
    });
  });
}

export async function openConfiguredApp(
  page: Page,
  hash = '',
  {
    blockStorageModule = false,
    cloudModuleGate,
    styles = false,
  }: {
    blockStorageModule?: boolean;
    cloudModuleGate?: Promise<void>;
    styles?: boolean;
  } = {},
) {
  await (bundle ??= buildFixture());
  if (blockStorageModule && !storageChunk) {
    throw new Error('Lazy cloud storage test chunk is missing.');
  }
  await page.route('**/cloud-session-assets/*', async (route) => {
    const path = new URL(route.request().url()).pathname.slice(
      assetPath.length,
    );
    const body = assets.get(path);
    if (body === undefined || (blockStorageModule && path === storageChunk)) {
      return route.fulfill({ status: 404 });
    }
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
