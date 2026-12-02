const man = 10_000;
const eok = 100_000_000;
const comma = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 8 });

function endpoint(amount: number, extraDigits: number) {
  const magnitude = Math.abs(amount);
  const baseStep = magnitude >= eok ? eok / 10 : magnitude >= man ? man : 1;
  const step = Math.max(1, baseStep / 10 ** extraDigits);
  const rounded = Math.round(magnitude / step) * step;
  const divisor = rounded >= eok ? eok : magnitude >= man ? man : 1;
  return {
    rounded: Math.sign(amount) * rounded,
    number: comma.format(
      amount === 0 ? 0 : (Math.sign(amount) * rounded) / divisor,
    ),
    unit: divisor === eok ? '억' : divisor === man ? '만' : '',
    approximate: rounded !== magnitude,
  };
}

const qualifier = (approximate: boolean) => (approximate ? '약 ' : '');

export function nodeTotalLabel(min: number, max = min): string {
  let low = endpoint(min, 0);
  if (min === max) return qualifier(low.approximate) + low.number + low.unit;

  let high = endpoint(max, 0);
  // Only add precision when the default rounding would erase the range.
  for (let digits = 1; low.rounded === high.rounded && digits <= 7; digits++) {
    low = endpoint(min, digits);
    high = endpoint(max, digits);
  }
  if (low.unit === high.unit) {
    return (
      qualifier(low.approximate || high.approximate) +
      low.number +
      '~' +
      high.number +
      high.unit
    );
  }
  const withUnit = (end: ReturnType<typeof endpoint>) =>
    qualifier(end.approximate) + end.number + (end.unit || '원');
  return withUnit(low) + '~' + withUnit(high);
}
