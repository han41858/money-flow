import { addNode } from './addNode';
import {
  chooseSavedFlow,
  openAuthenticated,
  openBlank,
  openExample,
} from './exampleFixture';
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { example } from '../src/app/example';

const manager = (p: Page) => p.getByRole('dialog', { name: '내 자금 흐름' });
async function library(p: Page) {
  await p.getByRole('button', { name: '내 자금 흐름', exact: true }).click();
  await expect(manager(p)).toBeVisible();
  return manager(p);
}
async function saved(p: Page) {
  await expect(
    p.getByRole('status').filter({ hasText: '클라우드에 저장됨' }),
  ).toBeVisible();
}
async function rename(p: Page, name: string) {
  const d = await library(p);
  await d.getByLabel('흐름 이름').fill(name);
  await d.getByRole('button', { name: '이름 변경' }).click();
  await expect(d.getByRole('button', { name: '이름 변경' })).toBeDisabled();
  await d.getByRole('button', { name: '목록 닫기' }).click();
  await expect(p.getByRole('main', { name, exact: true })).toBeVisible();
}
test('좁은 화면에서도 헤더에서 현재 흐름 이름을 수정하고 다시 열면 복원한다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await openBlank(page);
  const title = page.locator('.workspace-title');
  await title.getByRole('button').click();
  const input = title.getByRole('textbox', { name: '현재 흐름 이름' });
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('새 자금 흐름');
  await input.fill('   ');
  await input.press('Enter');
  await expect(input).toBeFocused();
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await expect(title.getByRole('status')).toHaveText('흐름 이름을 입력하세요.');
  await input.fill('취소할 이름');
  await input.press('Escape');
  await expect(title.getByRole('button')).toHaveText('새 자금 흐름');
  await expect(title.getByRole('button')).toBeFocused();
  await title.getByRole('button').click();
  await input.fill('  12월 자금 계획  ');
  await input.press('Enter');
  await expect(title.getByRole('button')).toHaveText('12월 자금 계획');
  await expect(title.getByRole('button')).toBeFocused();
  const tools = page.getByRole('button', { name: '편집 도구 열기' });
  await tools.click();
  await saved(page);
  await page.reload();
  await chooseSavedFlow(page, '12월 자금 계획');
  await expect(title.getByRole('button')).toHaveText('12월 자금 계획');
  await title.getByRole('button').click();
  await input.fill('다음 달 자금 계획');
  await input.press('Tab');
  await expect(title.getByRole('button')).toHaveText('다음 달 자금 계획');
});
test('브라우저를 닫고 다시 열면 편집 내용과 뷰포트가 복원되고 이력은 비워진다', async ({
  playwright,
  baseURL,
  launchOptions,
}, info) => {
  const profile = info.outputPath('browser-profile');
  const launch = () =>
    playwright.chromium.launchPersistentContext(profile, {
      ...launchOptions,
      baseURL,
    });
  let context = await launch();
  try {
    const page = await context.newPage();
    await openExample(page);
    await page
      .getByRole('button', { name: '새로 만들기', exact: true })
      .click();
    await addNode(page, '계좌');
    await page.getByLabel('이름', { exact: true }).fill('저장된 통장');
    await page.getByLabel('이름', { exact: true }).press('Enter');
    await page.getByRole('button', { name: '속성 닫기' }).click();
    const node = page.locator('.react-flow__node-money');
    const rect = (await node.boundingBox())!;
    await page.mouse.move(rect.x + 30, rect.y + 30);
    await page.mouse.down();
    await page.mouse.move(rect.x + 90, rect.y + 90, { steps: 6 });
    await page.mouse.up();
    const position = await node.evaluate((n) => n.style.transform);
    const canvas = page.locator('.react-flow__viewport');
    await page.getByRole('button', { name: '확대', exact: true }).click();
    await expect(page.getByLabel('확대 비율')).not.toHaveText('100%');
    await saved(page);
    const view = await canvas.getAttribute('style');
    await context.close();
    context = await launch();
    const next = await context.newPage();
    await openAuthenticated(next);
    await chooseSavedFlow(next, '새 자금 흐름');
    await expect(
      next.getByRole('main', { name: '새 자금 흐름' }),
    ).toBeVisible();
    await expect(next.locator('.react-flow__node-money')).toContainText(
      '저장된 통장',
    );
    await expect
      .poll(() =>
        next
          .locator('.react-flow__node-money')
          .evaluate((n) => n.style.transform),
      )
      .toBe(position);
    await expect(next.locator('.react-flow__viewport')).toHaveAttribute(
      'style',
      view!,
    );
    await expect(
      next.getByRole('button', { name: '실행 취소' }),
    ).toBeDisabled();
  } finally {
    await context.close();
  }
});
test('목록에서 열기·복제·삭제하고 JSON을 독립된 흐름으로 가져온다', async ({
  page,
}) => {
  await openExample(page);
  await rename(page, '11월 계획');
  let d = await library(page);
  const download = page.waitForEvent('download');
  await d
    .getByRole('button', { name: 'JSON 파일 다운로드', exact: true })
    .click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('11월 계획.json');
  const json = JSON.parse(await readFile((await file.path())!, 'utf8'));
  expect(json.name).toBe('11월 계획');
  expect(json.nodes).toHaveLength(7);
  await d.getByRole('button', { name: '복제', exact: true }).click();
  await expect(
    page.getByRole('main', { name: '11월 계획 복사본' }),
  ).toBeVisible();
  d = await library(page);
  await d.getByRole('button', { name: '11월 계획 열기' }).click();
  await expect(
    page.getByRole('main', { name: '11월 계획', exact: true }),
  ).toBeVisible();
  d = await library(page);
  await d.getByLabel('JSON 파일 선택').setInputFiles({
    name: 'backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        ...json,
        name: '가져온 계획',
        nodes: json.nodes.map((node: (typeof example.nodes)[number]) => ({
          ...node,
          owner: '이전 소유자',
        })),
      }),
    ),
  });
  await expect(page.getByRole('main', { name: '가져온 계획' })).toBeVisible();
  d = await library(page);
  const exported = page.waitForEvent('download');
  await d
    .getByRole('button', { name: 'JSON 파일 다운로드', exact: true })
    .click();
  const copy = JSON.parse(
    await readFile((await (await exported).path())!, 'utf8'),
  );
  expect(copy.id).not.toBe(json.id);
  expect(copy.nodes).toEqual(json.nodes);
  expect(copy.viewport).toEqual(json.viewport);
  await d.getByLabel('JSON 파일 선택').setInputFiles({
    name: 'new.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...json, schemaVersion: 3 })),
  });
  await expect(d.getByRole('alert')).toContainText('최신 버전');
  page.once('dialog', (e) => e.dismiss());
  await d.getByRole('button', { name: '삭제', exact: true }).click();
  await expect(d.getByLabel('흐름 이름')).toHaveValue('가져온 계획');
  page.once('dialog', (e) => e.accept());
  await d.getByRole('button', { name: '삭제', exact: true }).click();
  await expect(d).toBeHidden();
  await chooseSavedFlow(page, '11월 계획');
  d = await library(page);
  await expect(d.getByRole('button', { name: /가져온 계획/ })).toHaveCount(0);
  await expect(d.getByRole('button', { name: /11월 계획/ })).toHaveCount(2);
});
test('두 탭에서 같은 흐름을 편집하면 최신 내용 또는 현재 내용을 새 흐름으로 보관한다', async ({
  page,
  context,
}) => {
  await openExample(page);
  const other = await context.newPage();
  await openAuthenticated(other);
  await chooseSavedFlow(other, example.name);
  await addNode(page, '카드');
  await saved(page);
  await expect(other.locator('.react-flow__node-money')).toHaveCount(8);

  await other.evaluate(() => window.dispatchEvent(new Event('offline')));
  await addNode(other, '수입');
  await addNode(page, '지출');
  await saved(page);
  await expect(other.getByRole('alert')).toContainText('다른 기기');
  await other.evaluate(() => window.dispatchEvent(new Event('online')));
  await other.getByRole('button', { name: '새 흐름으로 보관' }).click();
  await expect(
    other.locator('.react-flow__node-money').filter({ hasText: '새 수입' }),
  ).toHaveCount(1);
  await expect(
    other.locator('.react-flow__node-money').filter({ hasText: '새 지출' }),
  ).toHaveCount(0);
  await rename(other, '충돌 복사본');
  await page.reload();
  await expect(
    page.locator('.startup-flow-grid').getByRole('button'),
  ).toHaveCount(2);
  await chooseSavedFlow(page, example.name);
  await expect(page.locator('.react-flow__node-money')).toHaveCount(9);
  await expect(
    page.locator('.react-flow__node-money').filter({ hasText: '새 지출' }),
  ).toHaveCount(1);
});

test('파일 손상 시 열려 있는 흐름을 유지한다', async ({ page }) => {
  await openExample(page);
  const d = await library(page);
  await d.getByLabel('JSON 파일 선택').setInputFiles({
    name: 'broken.json',
    mimeType: 'application/json',
    buffer: Buffer.from('not json'),
  });
  await expect(d.getByRole('alert')).toContainText('JSON 파일');
  await expect(d.getByLabel('흐름 이름')).toHaveValue(example.name);
  await expect(d.getByRole('button', { name: example.name })).toHaveCount(1);
});

test('저장 공간 부족 시 편집을 유지하고 재시도하면 복원된다', async ({
  page,
}) => {
  await openExample(page);
  await saved(page);
  await page.evaluate(() =>
    sessionStorage.setItem('test-cloud-save-quota', 'true'),
  );
  await addNode(page, '지출');
  await expect(page.getByRole('alert')).toContainText('저장 공간이 부족');
  await expect(page.locator('.react-flow__node-money')).toHaveCount(8);
  await page.getByRole('button', { name: '저장 다시 시도' }).click();
  await saved(page);
  await page.reload();
  await chooseSavedFlow(page, example.name);
  await expect(page.locator('.react-flow__node-money')).toHaveCount(8);
});

test('삭제한 흐름을 다른 탭이 덮어쓰지 않고 새 흐름으로 보관한다', async ({
  page,
  context,
}) => {
  await openExample(page);
  await saved(page);
  const other = await context.newPage();
  await openAuthenticated(other);
  await chooseSavedFlow(other, example.name);
  await saved(other);
  const d = await library(page);
  page.once('dialog', (e) => e.accept());
  await d.getByRole('button', { name: '삭제', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: '내 자금 흐름' }),
  ).toBeVisible();
  await expect(other.getByRole('alert')).toContainText('삭제되었습니다');
  await other.getByRole('button', { name: '새 흐름으로 보관' }).click();
  await saved(other);
  const copy = await library(other);
  const pending = other.waitForEvent('download');
  await copy.getByRole('button', { name: 'JSON 파일 다운로드' }).click();
  const exported = JSON.parse(
    await readFile((await (await pending).path())!, 'utf8'),
  );
  expect(exported.id).not.toBe(example.id);
  expect(exported.nodes).toEqual(example.nodes);
  await expect(copy.locator('.library-list button')).toHaveCount(1);
});

test('알림을 받기 전의 쓰기도 저장 트랜잭션에서 충돌을 감지한다', async ({
  page,
}) => {
  await openExample(page);
  await saved(page);
  await page.evaluate((id) => {
    const key = 'test-cloud-documents:test-user';
    const rows = JSON.parse(localStorage.getItem(key)!);
    const row = rows.find(
      (entry: { diagram: { id: string } }) => entry.diagram.id === id,
    );
    row.revision++;
    row.diagram.name = '다른 탭에서 저장한 이름';
    localStorage.setItem(key, JSON.stringify(rows));
  }, example.id);
  await addNode(page, '계좌');
  await expect(page.getByRole('alert')).toContainText('다른 기기');
  await page.getByRole('button', { name: '최신 내용 불러오기' }).click();
  await expect(
    page.getByRole('main', { name: '다른 탭에서 저장한 이름' }),
  ).toBeVisible();
  await expect(page.locator('.react-flow__node-money')).toHaveCount(7);
});

test('지원하지 않는 클라우드 흐름 버전을 보존하고 다른 흐름을 열 수 있다', async ({
  page,
}) => {
  await openExample(page);
  await page.getByRole('button', { name: '새로 만들기', exact: true }).click();
  await expect(page.getByRole('main', { name: '새 자금 흐름' })).toBeVisible();
  await page.evaluate(() => {
    const key = 'test-cloud-documents:test-user';
    const rows = JSON.parse(localStorage.getItem(key)!);
    const row = rows.find(
      (entry: { diagram: { name: string } }) =>
        entry.diagram.name === '새 자금 흐름',
    );
    row.diagram.schemaVersion = 99;
    localStorage.setItem(key, JSON.stringify(rows));
  });
  await page.reload();
  await chooseSavedFlow(page, '새 자금 흐름');
  const alert = page.getByRole('alert');
  await expect(alert).toHaveText(
    '더 최신 버전의 다이어그램입니다. 앱을 업데이트한 뒤 다시 여세요.',
  );
  await expect(
    alert.getByRole('button', { name: '연결 다시 시도' }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: example.name }).click();
  await expect(page.getByRole('main', { name: example.name })).toBeVisible();
  const d = await library(page);
  await d.getByRole('button', { name: '새 자금 흐름 열기' }).click();
  await expect(d.getByRole('alert')).toContainText('최신 버전');
  await expect(d.getByLabel('흐름 이름')).toHaveValue(example.name);
});

test('기존 IndexedDB 버전 1의 흐름을 자동 삭제하거나 이전하지 않는다', async ({
  page,
}) => {
  await page.route('**/legacy-db', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
  );
  await page.goto('/legacy-db');
  const rows = [
    example,
    { ...example, id: 'legacy-other', name: '다른 흐름' },
  ].map((diagram) => ({ id: diagram.id, diagram, revision: 7, fit: false }));
  await page.evaluate(async (entries) => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('money-flow', 1);
      request.onerror = () => reject(request.error);
      request.onupgradeneeded = () => {
        const db = request.result;
        const docs = db.createObjectStore('diagrams', { keyPath: 'id' });
        for (const row of entries) {
          docs.add({
            ...row,
            diagram: {
              ...row.diagram,
              nodes: row.diagram.nodes.map((node) => ({
                ...node,
                owner: '이전 소유자',
              })),
            },
          });
        }
        db.createObjectStore('settings').put(entries[0].id, 'last');
      };
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
    });
  }, rows);
  await openAuthenticated(page);
  await expect(page.getByText('저장된 자금 흐름이 없습니다.')).toBeVisible();
  await expect(page.locator('.startup-flow-grid button')).toHaveCount(0);
  const stored = await page.evaluate(
    async () =>
      new Promise<unknown>((resolve, reject) => {
        const request = indexedDB.open('money-flow', 1);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const result = db
            .transaction('diagrams')
            .objectStore('diagrams')
            .getAll();
          result.onsuccess = () => resolve(result.result);
          result.onerror = () => reject(result.error);
          db.close();
        };
      }),
  );
  expect(stored).toHaveLength(rows.length);
  expect(stored).toEqual(
    expect.arrayContaining(
      rows.map((row) => ({
        ...row,
        diagram: {
          ...row.diagram,
          nodes: row.diagram.nodes.map((node) => ({
            ...node,
            owner: '이전 소유자',
          })),
        },
      })),
    ),
  );
});

test('새로고침 후 저장된 여러 흐름 중 하나를 고르거나 빈 흐름을 시작한다', async ({
  page,
}) => {
  await openExample(page);
  await page.getByRole('button', { name: '새로 만들기', exact: true }).click();
  await rename(page, '두 번째 흐름');
  await page.reload();

  const choices = page.locator('.startup-flow-grid');
  await expect(
    page.getByRole('heading', { name: '내 자금 흐름' }),
  ).toBeVisible();
  await expect(choices.getByRole('button')).toHaveCount(2);
  await expect(choices.locator('time')).toHaveCount(2);
  await expect(page.locator('#editor-main')).toHaveCount(0);
  await chooseSavedFlow(page, example.name);
  await expect(page.locator('.react-flow__node-money')).toHaveCount(7);

  await page.reload();
  await page.getByRole('button', { name: '새로 만들기' }).click();
  await expect(page.locator('#editor-main')).toBeVisible();
  await expect(page.locator('.react-flow__node-money')).toHaveCount(0);
  const dialog = await library(page);
  await expect(
    dialog.getByRole('button', { name: example.name + ' 열기' }),
  ).toBeVisible();
  await expect(
    dialog.getByRole('button', { name: '두 번째 흐름 열기' }),
  ).toBeVisible();
});
