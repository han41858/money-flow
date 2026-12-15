import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { example } from '../src/app/example';
import { contrast } from '../src/lib/brands/palette';
import type { MoneyNode } from '../src/types/diagram';
import { openBlank, openExample } from './exampleFixture';

type PaletteCase = {
  name: string;
  fill: string;
} & (
  | { type: 'income' | 'account' | 'card'; institutionId?: string }
  | { type: 'expense'; category: 'consumption' | 'saving' | 'loan' }
);

const palette: PaletteCase[] = [
  {
    name: '카카오뱅크',
    type: 'account',
    institutionId: 'kakao',
    fill: '#fff5b0',
  },
  { name: 'KB국민은행', type: 'account', institutionId: 'kb', fill: '#ffebc4' },
  {
    name: '현대카드',
    type: 'card',
    institutionId: 'hyundai-card',
    fill: '#e9effb',
  },
  {
    name: '롯데카드',
    type: 'card',
    institutionId: 'lotte-card',
    fill: '#f9edf3',
  },
  { name: '미지정 계좌', type: 'account', fill: '#edf2fa' },
  { name: '미지정 카드', type: 'card', fill: '#edf2fa' },
  { name: '급여', type: 'income', fill: '#e2f5ee' },
  {
    name: '일반 소비',
    type: 'expense',
    category: 'consumption',
    fill: '#ffffff',
  },
  { name: '저축·투자', type: 'expense', category: 'saving', fill: '#ecf5e6' },
  { name: '대출 상환', type: 'expense', category: 'loan', fill: '#f7ecfa' },
  {
    name: '사용자 금융사',
    type: 'account',
    institutionId: 'custom',
    fill: '#ebe2f4',
  },
];

const nodeId = (index: number) => `palette-${index}`;
const node = (page: Page, index: number) =>
  page.locator(`.react-flow__node-money[data-id="${nodeId(index)}"]`);
const background = (page: Page, index: number) =>
  node(page, index).locator('.money-node > svg > rect');

const nodes: MoneyNode[] = palette.map((entry, index) => {
  const core = {
    id: nodeId(index),
    name: entry.name,
    position: { x: (index % 3) * 180, y: Math.floor(index / 3) * 82 },
  };
  return entry.type === 'expense'
    ? { ...core, type: entry.type, category: entry.category }
    : { ...core, type: entry.type, institutionId: entry.institutionId };
});

test('모바일 빈 캔버스 안내에서 편집 도구를 열어 수입을 추가한다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openBlank(page);
  const emptyCanvas = page.locator('.empty-canvas');
  await expect(emptyCanvas).toBeVisible();
  const openTools = emptyCanvas.getByRole('button', {
    name: '편집 도구에서 노드 추가',
    exact: true,
  });
  await expect(openTools).toBeVisible();
  await openTools.click();

  const tools = page.getByRole('dialog', { name: '편집 도구', exact: true });
  await expect(tools).toBeVisible();
  await tools.getByRole('button', { name: '노드 추가', exact: true }).click();
  await tools
    .getByRole('group', { name: '돈의 흐름' })
    .getByRole('button', { name: '수입', exact: true })
    .click();
  await expect(page.locator('.react-flow__node-money')).toHaveCount(1);
  await expect(emptyCanvas).toHaveCount(0);
});

test('파스텔 노드 배경이 편집·공유 화면과 SVG·PNG에서 일치한다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openExample(page, {
    ...example,
    nodes,
    groups: [],
    edges: [],
    customInstitutions: [
      { id: 'custom', name: '사용자 금융사', color: '#6e32ad' },
    ],
  });

  const editorFills: string[] = [];
  for (const [index, { fill }] of palette.entries()) {
    await expect(node(page, index)).toBeInViewport({ ratio: 1 });
    const rect = background(page, index);
    await expect(rect).toHaveAttribute('fill', /^#[0-9a-f]{6}$/i);
    await expect(rect).toHaveAttribute('stroke', /^#[0-9a-f]{6}$/i);
    expect(await rect.getAttribute('stroke')).not.toBe(fill);
    editorFills.push((await rect.getAttribute('fill'))!);
    expect.soft(editorFills[index]).toBe(fill);
  }
  const [kakao, kb] = editorFills;
  expect
    .soft(contrast(kakao, '#000000'))
    .toBeGreaterThan(contrast('#ebc638', '#000000'));
  expect
    .soft(contrast(kakao, '#000000'))
    .toBeGreaterThan(contrast(kb, '#000000'));

  await page.getByRole('button', { name: '공유', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const download = async (format: 'SVG' | 'PNG') => {
    const next = page.waitForEvent('download');
    await dialog.getByRole('button', { name: `${format} 저장` }).click();
    return readFile((await (await next).path())!);
  };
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
      const cards = Array.from(xml.querySelectorAll('svg[aria-label]'));
      return names.map((name) => {
        const card = cards.find(
          (el) => el.getAttribute('aria-label') === name,
        )!;
        const rect = card.querySelector(':scope > rect')!;
        // Sample the flat fill to the left of the icon, away from rounded corners.
        const x = Number(card.getAttribute('x')) + 5;
        const y =
          Number(card.getAttribute('y')) +
          Number(card.getAttribute('height')) / 2;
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
            Array.from(pixel.slice(0, 3), (c) =>
              c.toString(16).padStart(2, '0'),
            ).join(''),
          alpha: pixel[3],
        };
      });
    },
    { svg, png, names: palette.map(({ name }) => name) },
  );
  expect(exported).toEqual(
    editorFills.map((fill) => ({ svgFill: fill, pngFill: fill, alpha: 255 })),
  );

  await dialog.getByRole('button', { name: '공유 링크 만들기' }).click();
  const url = dialog.getByLabel('읽기 전용 주소');
  await expect(url).toHaveValue(/#d=test-user\/[^/]+$/);
  await page.goto(await url.inputValue());
  await expect(page.getByText('Money Flow · 읽기 전용')).toBeVisible();
  // 공유 링크는 노드 ID를 재생성하므로 카드 이름으로 대응시킨다.
  for (const [index, { name }] of palette.entries()) {
    const rect = page
      .locator('.shared-page .money-node')
      .filter({ has: page.getByText(name, { exact: true }) })
      .locator(':scope > svg > rect');
    await expect(rect).toHaveAttribute('fill', editorFills[index]);
  }
});
