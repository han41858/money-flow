import {
  createLucideIcon,
  Landmark,
  CreditCard,
  ReceiptText,
} from 'lucide-react';
import { tint } from '../../lib/brands/palette';
import { institutions } from '../../lib/brands/registry';
import type { Diagram, MoneyNode } from '../../types/diagram';

export const kindNames = {
  income: '수입',
  account: '계좌',
  card: '카드',
  expense: '지출',
};
export function newNodeName(type: MoneyNode['type']) {
  return '새 ' + kindNames[type];
}

const BanknoteCoins = createLucideIcon('banknote-coins', [
  [
    'path',
    {
      d: 'M11 16H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4',
      key: 'bill',
    },
  ],
  ['circle', { cx: '10', cy: '10', r: '2', key: 'bill-mark' }],
  ['circle', { cx: '17.5', cy: '16.5', r: '4.5', key: 'coin' }],
  ['path', { d: 'M17.5 15v3', key: 'coin-mark' }],
]);

export const kindIcons = {
  income: BanknoteCoins,
  account: Landmark,
  card: CreditCard,
  expense: ReceiptText,
};
const categoryNames = {
  consumption: '일반 소비',
  saving: '저축·투자',
  loan: '대출 상환',
};

const expenseFills = {
  consumption: '#ffffff',
  saving: '#ecf5e6',
  loan: '#f7ecfa',
};

function defaultCardFill(node: MoneyNode) {
  if (node.type === 'expense') return expenseFills[node.category];
  if (node.type === 'income') return '#e2f5ee';
  return '#edf2fa';
}

export function describe(node: MoneyNode, diagram: Diagram) {
  const { institutionId } = node;
  const customBrand = diagram.customInstitutions.find(
    (brand) => brand.id === institutionId,
  );
  const builtInBrand = customBrand
    ? undefined
    : institutions.find((brand) => brand.id === institutionId);
  const brand = customBrand ?? builtInBrand;
  const category = node.type === 'expense' ? node.category : undefined;
  const subtitle =
    node.type === 'expense'
      ? categoryNames[node.category]
      : node.type === 'income'
        ? (node.payer ?? '월 급여')
        : (brand?.name ?? '금융사 미지정');
  const color =
    brand?.color ??
    (node.type === 'income'
      ? '#31816c'
      : category === 'saving'
        ? '#638454'
        : '#727987');
  const plainExpense = category === 'consumption';
  return {
    kind: kindNames[node.type],
    subtitle,
    color,
    cardFill: plainExpense
      ? expenseFills.consumption
      : (builtInBrand?.cardFill ??
        (brand ? tint(brand.color, 0.14) : defaultCardFill(node))),
    cardStroke: plainExpense ? '#d7dde6' : tint(color, 0.36),
    Icon: kindIcons[node.type],
  };
}
