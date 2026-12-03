import type { Page } from '@playwright/test';
import { example } from '../src/app/example';

type Viewport = typeof example.viewport;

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
    ({ diagram, additional, viewports }) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('money-flow', 2);
        request.onerror = () => reject(request.error);
        request.onupgradeneeded = () => {
          const db = request.result;
          const store = db.createObjectStore('diagrams', { keyPath: 'id' });
          for (const flow of [diagram, ...additional]) {
            const viewport = Object.hasOwn(viewports, flow.id)
              ? viewports[flow.id]
              : undefined;
            store.add({
              id: flow.id,
              diagram: viewport ? { ...flow, viewport } : flow,
              revision: 1,
              fit: !viewport,
            });
          }
          db.createObjectStore('settings').put(diagram.id, 'last');
        };
        request.onsuccess = () => {
          request.result.close();
          resolve();
        };
      }),
    { diagram, additional, viewports },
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
  await page.goto('/');
  await chooseSavedFlow(page, example.name);
}

export async function chooseSavedFlow(page: Page, name: string) {
  await page
    .locator('.startup-flow-list')
    .getByRole('button', { name })
    .click();
}
