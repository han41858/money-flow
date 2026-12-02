import { expect, test, type Page } from '@playwright/test';
import { example } from '../src/app/example';
import { openExample } from './exampleFixture';

function monthlyFlow(
  income: [number, number],
  spending: [number, number],
  repayment: [number, number],
) {
  const amounts = new Map([
    ['salary-a', income],
    ['salary-b', [0, 0]],
    ['spending', spending],
    ['bill', repayment],
  ]);
  return {
    ...example,
    nodes: example.nodes.map((node) =>
      node.id === 'telecom'
        ? { ...node, type: 'expense' as const, category: 'loan' as const }
        : node,
    ),
    edges: example.edges.map((edge) => {
      const amount = amounts.get(edge.id);
      return amount ? { ...edge, min: amount[0], max: amount[1] } : edge;
    }),
  };
}

async function expectMonthlyAmounts(page: Page, values: string[]) {
  const metrics = page.locator('#editor-main > .metrics');
  const amounts = metrics.locator('.metric strong');
  await expect(amounts).toHaveText(values);
  for (const amount of await amounts.all()) {
    await expect(amount).toHaveCSS('text-align', 'right');
  }
  await page.evaluate(() => document.fonts.ready.then(() => undefined));

  const rendered = await amounts.evaluateAll((elements) => {
    function typography(element: Element) {
      const style = getComputedStyle(element);
      return {
        family: style.fontFamily,
        weight: style.fontWeight,
        size: style.fontSize,
        variant: style.fontVariantNumeric,
        spacing: style.letterSpacing,
      };
    }

    return elements.map((element) => {
      const card = element.closest('.metric')!.getBoundingClientRect();
      const unit = element.querySelector('small')!;
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      const fragments: DOMRect[] = [];
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        range.selectNodeContents(text);
        fragments.push(...Array.from(range.getClientRects()));
      }
      return {
        number: typography(element),
        unit: typography(unit),
        alignedRight:
          Math.abs(
            fragments.at(-1)!.right -
              (card.right -
                parseFloat(
                  getComputedStyle(element.closest('.metric')!).paddingRight,
                ) -
                1),
          ) <= 1,
        fits:
          fragments.length > 0 &&
          fragments.every(
            (rect) =>
              rect.width > 0 &&
              rect.left >= Math.max(0, card.left) - 1 &&
              rect.right <=
                Math.min(document.documentElement.clientWidth, card.right) +
                  1 &&
              rect.top >= card.top - 1 &&
              rect.bottom <= card.bottom + 1,
          ),
      };
    });
  });

  for (const [index, amount] of rendered.entries()) {
    expect(amount.number, values[index]).toEqual(rendered[0].number);
    expect(amount.unit, values[index]).toEqual(rendered[0].unit);
    expect(amount.fits, values[index]).toBe(true);
    expect(amount.alignedRight, values[index]).toBe(true);
  }
  expect(
    await page.evaluate(() => {
      const root = document.documentElement;
      return root.scrollWidth <= root.clientWidth;
    }),
  ).toBe(true);
}

for (const width of [320, 390, 1280]) {
  test.describe(`월간 집계 ${width}px`, () => {
    test.use({
      viewport: { width, height: 800 },
      isMobile: width < 720,
      hasTouch: width < 720,
    });

    test('음수 잔액과 대출 상환액을 같은 스타일의 정확한 원 금액으로 표시한다', async ({
      page,
    }) => {
      await openExample(
        page,
        monthlyFlow([0, 0], [690_952, 690_952], [3_000_000, 3_000_000]),
      );
      await expectMonthlyAmounts(page, [
        '0원',
        '690,952원',
        '-3,690,952원',
        '3,000,000원',
      ]);
      if (width === 1280) {
        await expect(
          page.locator('.edge-label').getByText('300만', { exact: true }),
        ).toBeVisible();
      }
    });

    test('억 단위 범위의 양 끝을 자르거나 축약하지 않는다', async ({
      page,
    }) => {
      await openExample(
        page,
        monthlyFlow(
          [135_000_000, 145_000_000],
          [5_000_000, 10_000_000],
          [20_000_000, 25_000_000],
        ),
      );
      await expectMonthlyAmounts(page, [
        '135,000,000~145,000,000원',
        '5,000,000~10,000,000원',
        '100,000,000~120,000,000원',
        '20,000,000~25,000,000원',
      ]);
    });
  });
}

for (const { income, incomeText, balance } of [
  { income: 3_690_952, incomeText: '3,690,952원', balance: '0원' },
  { income: 4_000_000, incomeText: '4,000,000원', balance: '309,048원' },
]) {
  test(`잔액 ${balance}에도 공통 숫자와 원 단위 스타일을 적용한다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await openExample(
      page,
      monthlyFlow([income, income], [690_952, 690_952], [3_000_000, 3_000_000]),
    );
    await expectMonthlyAmounts(page, [
      incomeText,
      '690,952원',
      balance,
      '3,000,000원',
    ]);
  });
}
