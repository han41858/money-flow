import type { Diagram } from '../types/diagram';
import { monthlySummary } from '../features/summary/monthlySummary';

export function Metrics({ diagram }: { diagram: Diagram }) {
  return (
    <div className="metrics">
      {monthlySummary(diagram)
        .filter(({ visible }) => visible)
        .map(({ icon: Icon, theme, label, start, end, background, color }) => (
          <div className={'metric ' + theme} key={theme}>
            <span className="metric-icon" style={{ background, color }}>
              <Icon size={21} />
            </span>
            <div>
              <span>{label}</span>
              <strong>
                {start}
                {end !== undefined && (
                  <>
                    ~<wbr />
                    {end}
                  </>
                )}
                <small>원</small>
              </strong>
            </div>
          </div>
        ))}
    </div>
  );
}
