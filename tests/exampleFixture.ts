import type { Page } from '@playwright/test';
import { example } from '../src/app/example';

export async function seedExample(
  page: Page,
  diagram = example,
  additional: (typeof example)[] = [],
) {
  const fixture = '**/__example-fixture';
  await page.route(fixture, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
  );
  await page.goto('/__example-fixture');
  await page.evaluate(
    ({ diagram, additional }) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('money-flow', 2);
        request.onerror = () => reject(request.error);
        request.onupgradeneeded = () => {
          const db = request.result;
          const store = db.createObjectStore('diagrams', { keyPath: 'id' });
          for (const flow of [diagram, ...additional]) {
            store.add({ id: flow.id, diagram: flow, revision: 1, fit: true });
          }
          db.createObjectStore('settings').put(diagram.id, 'last');
        };
        request.onsuccess = () => {
          request.result.close();
          resolve();
        };
      }),
    { diagram, additional },
  );
  await page.unroute(fixture);
}

export async function openExample(page: Page, diagram = example) {
  await seedExample(page, diagram);
  await page.goto('/');
  await chooseSavedFlow(page, example.name);
}

export async function chooseSavedFlow(page: Page, name: string) {
  await page
    .locator('.startup-flow-list')
    .getByRole('button', { name })
    .click();
}
