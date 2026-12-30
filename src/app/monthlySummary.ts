import { ArrowDownLeft, ArrowUpRight, Coins, Wallet } from 'lucide-react';
import type { Diagram } from '../types/diagram';
import { difference, sum } from '../features/edges/money';

const wonNumber = new Intl.NumberFormat('ko-KR', {
  maximumFractionDigits: 20,
});

export function monthlySummary({ nodes, edges }: Diagram) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const expense = (category: 'consumption' | 'loan') =>
    sum(
      edges.filter(({ target }) => {
        const node = byId.get(target);
        return node?.type === 'expense' && node.category === category;
      }),
    );

  const income = sum(
    edges.filter(({ source }) => byId.get(source)?.type === 'income'),
  );
  const spending = expense('consumption');
  const repayment = expense('loan');
  const balance = difference(income, {
    min: spending.min + repayment.min,
    max: spending.max + repayment.max,
  });
  return [
    {
      icon: ArrowDownLeft,
      theme: 'income',
      label: '월 수입',
      value: income,
      visible: true,
      background: '#e2f2e9',
      color: '#297052',
    },
    {
      icon: ArrowUpRight,
      theme: 'spend',
      label: '월 소비 지출',
      value: spending,
      visible: true,
      background: '#fbebe3',
      color: '#a85334',
    },
    {
      icon: Wallet,
      theme: 'balance',
      label: '월 잔액',
      value: balance,
      visible: true,
      background: '#edf1da',
      color: '#667429',
    },
    {
      icon: Coins,
      theme: 'loan',
      label: '월 대출 상환',
      value: repayment,
      visible: nodes.some(
        (node) => node.type === 'expense' && node.category === 'loan',
      ),
      background: '#e7edf6',
      color: '#3f628a',
    },
  ].map(({ value, ...metric }) => ({
    ...metric,
    start: wonNumber.format(value.min || 0),
    end: value.min === value.max ? undefined : wonNumber.format(value.max || 0),
  }));
}
