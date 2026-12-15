import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { example } from '../src/app/example';
import { openAuthenticated, openExample } from './exampleFixture';

const region = (page: Page, name: string) =>
  page.locator('.group-region').filter({ hasText: name });

function cssColor(hex: string) {
  const rgb = [1, 3, 5].map((index) =>
    parseInt(hex.slice(index, index + 2), 16),
  );
  return `rgb(${rgb.join(', ')})`;
}

test.use({ viewport: { width: 1280, height: 800 } });

test('새 그룹을 연속 추가하면 서로 다른 파스텔 배경을 사용한다', async ({
  page,
}) => {
  await openAuthenticated(page);
  await page.getByRole('button', { name: '새로 만들기' }).click();
  const palette = ['#e4f2e7', '#e4effa', '#f7e5ee', '#f8f2e4'];
  const fills = ['#f1f8f3', '#f1f5f8', '#f8f1f5', '#f8f6f1'];
  for (const [index, fill] of palette.entries()) {
    await page.getByRole('button', { name: '그룹 추가' }).click();
    await expect(region(page, '새 그룹')).toHaveCount(index + 1);
    await expect.soft(page.getByLabel('배경색')).toHaveValue(fill);
    await expect
      .soft(page.locator('.group-region.active'))
      .toHaveCSS('background-color', cssColor(fills[index]));
  }
});

test('기존 중첩 그룹의 배경이 편집·공유 화면과 SVG·PNG에서 일치한다', async ({
  page,
}) => {
  const groups = [
    {
      id: 'palette-parent',
      name: '슬레이트 상위 그룹',
      color: '#293650',
      position: { x: 100, y: 100 },
      width: 480,
      height: 350,
    },
    {
      id: 'palette-child',
      parentId: 'palette-parent',
      name: '분홍 하위 그룹',
      color: '#f2c9dd',
      position: { x: 240, y: 180 },
      width: 260,
      height: 200,
    },
  ];
  const fills = ['#f1f3f8', '#f8f1f4'];
  const account = example.nodes.find((node) => node.type === 'account')!;
  await openExample(page, {
    ...example,
    groups,
    nodes: [
      { ...account, groupId: groups[1].id, position: { x: 265, y: 240 } },
    ],
    edges: [],
  });

  for (const [index, group] of groups.entries()) {
    const area = region(page, group.name);
    await expect(area).toBeInViewport();
    await expect(area).toHaveCSS('border-top-style', 'dashed');
    await area.locator('.group-title svg').click();
    await expect(page.getByLabel('배경색')).toHaveValue(group.color);
    await expect(area).toHaveCSS('border-top-style', 'solid');
    await page.mouse.move(2, 2);
    await expect(area).toHaveCSS('outline-width', '2px');
    await expect
      .soft(area)
      .toHaveCSS('background-color', cssColor(fills[index]));
  }

  await page.getByRole('button', { name: '공유', exact: true }).click();
  const dialog = page.getByRole('dialog');
  async function download(format: 'SVG' | 'PNG') {
    const next = page.waitForEvent('download');
    await dialog.getByRole('button', { name: `${format} 저장` }).click();
    return readFile((await (await next).path())!);
  }
  const svg = (await download('SVG')).toString('utf8');
  const png = (await download('PNG')).toString('base64');
  const exported = await page.evaluate(
    async ({ svg, png, names }) => {
      const xml = new DOMParser().parseFromString(svg, 'image/svg+xml');
      const [left, top, width, height] = xml.documentElement
        .getAttribute('viewBox')!
        .split(/\s+/)
        .map(Number);
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      const layers = Array.from(xml.documentElement.children);
      return names.map((name) => {
        const layer = layers.find(
          (el) =>
            el.localName === 'g' &&
            el.querySelector('text')?.textContent === name,
        )!;
        const rect = layer.querySelector('rect')!;
        // Sample below the title and the account, inside each group's flat fill.
        const x = Number(rect.getAttribute('x')) + 20;
        const y =
          Number(rect.getAttribute('y')) +
          Number(rect.getAttribute('height')) -
          20;
        const pixel = ctx.getImageData(
          Math.floor(((x - left) * canvas.width) / width),
          Math.floor(((y - top) * canvas.height) / height),
          1,
          1,
        ).data;
        return {
          svgFill: rect.getAttribute('fill'),
          pngFill:
            '#' +
            Array.from(pixel.slice(0, 3), (channel) =>
              channel.toString(16).padStart(2, '0'),
            ).join(''),
          alpha: pixel[3],
        };
      });
    },
    { svg, png, names: groups.map(({ name }) => name) },
  );
  expect
    .soft(exported)
    .toEqual(
      fills.map((fill) => ({ svgFill: fill, pngFill: fill, alpha: 255 })),
    );

  await dialog.getByRole('button', { name: '공유 링크 만들기' }).click();
  const url = dialog.getByLabel('읽기 전용 주소');
  await expect(url).toHaveValue(/#d=test-user\/[^/]+$/);
  await page.goto(await url.inputValue());
  await expect(page.getByText('Money Flow · 읽기 전용')).toBeVisible();
  for (const [index, { name }] of groups.entries()) {
    await expect(region(page, name)).toHaveCSS(
      'background-color',
      cssColor(fills[index]),
    );
  }
});
