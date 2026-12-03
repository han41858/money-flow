import {
  ArrowDownLeft,
  ArrowUpRight,
  Coins,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { Diagram } from '../types/diagram';
import { difference, sum } from '../features/edges/money';

const wonNumber = new Intl.NumberFormat('ko-KR', {
  maximumFractionDigits: 20,
});

function Summary({
  icon: Icon,
  label,
  value,
  theme,
}: {
  icon: LucideIcon;
  label: string;
  value: { min: number; max: number };
  theme: string;
}) {
  return (
    <div className={'metric ' + theme}>
      <span className="metric-icon">
        <Icon size={21} />
      </span>
      <div>
        <span>{label}</span>
        <strong>
          {wonNumber.format(value.min || 0)}
          {value.min !== value.max && (
            <>
              ~<wbr />
              {wonNumber.format(value.max || 0)}
            </>
          )}
          <small>원</small>
        </strong>
      </div>
    </div>
  );
}

export function Metrics({ diagram }: { diagram: Diagram }) {
  const { nodes, edges } = diagram;
  const byId = new Map(nodes.map((n) => [n.id, n]));

  function expense(category: 'consumption' | 'loan') {
    return sum(
      edges.filter((e) => {
        const n = byId.get(e.target);
        return n?.type === 'expense' && n.category === category;
      }),
    );
  }

  const income = sum(
    edges.filter((e) => byId.get(e.source)?.type === 'income'),
  );
  const spending = expense('consumption');
  const repayment = expense('loan');
  const balance = difference(income, {
    min: spending.min + repayment.min,
    max: spending.max + repayment.max,
  });

  return (
    <div className="metrics">
      <Summary
        icon={ArrowDownLeft}
        theme="income"
        label="월 수입"
        value={income}
      />
      <Summary
        icon={ArrowUpRight}
        theme="spend"
        label="월 소비 지출"
        value={spending}
      />
      <Summary icon={Wallet} theme="balance" label="월 잔액" value={balance} />
      {nodes.some((n) => n.type === 'expense' && n.category === 'loan') && (
        <Summary
          icon={Coins}
          theme="loan"
          label="월 대출 상환"
          value={repayment}
        />
      )}
    </div>
  );
}
