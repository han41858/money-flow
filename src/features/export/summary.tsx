import { monthlySummary } from '../summary/monthlySummary';
import type { Diagram } from '../../types/diagram';
import type { MeasureText } from '../nodes/sizing';
import type { Box } from '../edges/geometry';

const margin = 40;
const gap = 12;
const diagramGap = 40;
const height = 70;
const padding = 12;
const valueSize = 22;
const textInset = 54;

export function exportSummary(
  diagram: Diagram,
  diagramFrame: Box,
  measure: MeasureText,
) {
  const metrics = monthlySummary(diagram).map((metric) => ({
    ...metric,
    amount:
      metric.end === undefined ? metric.start : metric.start + '~' + metric.end,
  }));
  const gutters = (metrics.length - 1) * gap;
  const cardWidth = Math.ceil(
    Math.max(
      166,
      ...metrics.map(
        ({ amount }) =>
          measure(amount + ' 원', valueSize, true) + textInset + padding + 2,
      ),
      (diagramFrame.width - 2 * margin - gutters) / metrics.length,
    ),
  );
  const width = metrics.length * cardWidth + gutters + 2 * margin;
  const frame = {
    x: diagramFrame.x - Math.floor((width - diagramFrame.width) / 2),
    y: diagramFrame.y - height - diagramGap,
    width,
    height: diagramFrame.height + height + diagramGap,
  };

  return {
    frame,
    artwork: (
      <g className="monthly-summary" aria-label="월간 요약">
        {metrics.map(
          ({ icon: Icon, theme, label, amount, background, color }, index) => {
            const x = frame.x + margin + index * (cardWidth + gap);
            const y = frame.y + margin;
            return (
              <g key={theme} className="summary-card">
                <rect
                  x={x}
                  y={y}
                  width={cardWidth}
                  height={height}
                  rx={12}
                  fill="white"
                  stroke="#d9dce2"
                />
                <rect
                  x={x + padding}
                  y={y + 19}
                  width={32}
                  height={32}
                  rx={11}
                  fill={background}
                />
                <Icon
                  x={x + padding + 5.5}
                  y={y + 24.5}
                  size={21}
                  color={color}
                />
                <text x={x + textInset} y={y + 24} fontSize={12} fill="#5d626c">
                  {label}
                </text>
                <text
                  x={x + cardWidth - padding}
                  y={y + 51}
                  textAnchor="end"
                  fontSize={valueSize}
                  fontWeight={700}
                >
                  {amount}
                  <tspan dx={3} fontSize={13} fontWeight={550}>
                    원
                  </tspan>
                </text>
              </g>
            );
          },
        )}
      </g>
    ),
  };
}
