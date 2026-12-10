import { expect, type Page } from '@playwright/test';
import { example } from '../src/app/example';
import { openConfiguredApp, simulateOnline } from './cloudAppFixture';

type Viewport = typeof example.viewport;

export async function openAuthenticated(page: Page, hash = '') {
  await simulateOnline(page);
  await page.addInitScript(() => {
    sessionStorage.setItem('test-auth-auto-restore', 'true');
    localStorage.setItem('test-cloud-session', 'test-user');
  });
  await openConfiguredApp(page, hash, { styles: true });
}

export async function seedExample(
  page: Page,
  diagram = example,
  additional: (typeof example)[] = [],
  viewports: Partial<Record<string, Viewport>> = {},
) {
  const fixture = '**/__example-fixture';
  await page.route(fixture, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
  );
  await page.goto('/__example-fixture');
  await page.evaluate(
    ({ flows, viewports }) => {
      const rows = flows.map((diagram) => {
        const viewport = Object.hasOwn(viewports, diagram.id)
          ? viewports[diagram.id]
          : undefined;
        return {
          diagram: viewport ? { ...diagram, viewport } : diagram,
          revision: 1,
          fit: !viewport,
        };
      });
      localStorage.setItem(
        'test-cloud-documents:test-user',
        JSON.stringify(rows),
      );
    },
    { flows: [diagram, ...additional], viewports },
  );
  await page.unroute(fixture);
}

export async function openExample(
  page: Page,
  diagram = example,
  viewport?: Viewport,
) {
  await seedExample(
    page,
    diagram,
    [],
    viewport ? { [diagram.id]: viewport } : {},
  );
  await openAuthenticated(page);
  await chooseSavedFlow(page, diagram.name);
}

export async function openBlank(page: Page) {
  await openAuthenticated(page);
  await page.getByRole('button', { name: '새로 만들기', exact: true }).click();
  await expect(page.locator('#editor-main')).toBeVisible();
}

export async function chooseSavedFlow(page: Page, name: string) {
  await page
    .locator('.startup-flow-grid')
    .getByRole('button')
    .filter({ has: page.getByText(name, { exact: true }) })
    .click();
}
