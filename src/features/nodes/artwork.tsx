import type { FlowNode } from '../editor/graph';
import { type Size } from '../groups/geometry';

import {
  cardFont,
  fittedCardLabel,
  layoutTotals,
  type MeasureText,
  nameX,
  nameFontSize,
  totalFontSize,
  totalLineHeight,
} from './sizing';

type Props = {
  data: FlowNode['data'];
  measure: MeasureText;
  size: Size;
  hideName?: boolean;
  hideIcon?: boolean;
  decorative?: boolean;
  x?: number;
  y?: number;
};

export function NodeArtwork({
  data,
  measure,
  size,
  hideName = false,
  hideIcon = false,
  decorative = false,
  x = 0,
  y = 0,
}: Props) {
  const { cardFill, Icon } = data.appearance;
  const { width, height } = size;
  const showTotals = !decorative && data.totals.length > 0;
  return (
    <svg
      x={x}
      y={y}
      width={width}
      height={height}
      overflow={showTotals ? 'visible' : undefined}
      fontFamily={cardFont}
      role={decorative ? undefined : 'img'}
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : data.node.name}
      aria-description={
        decorative
          ? undefined
          : data.totals.map(({ description }) => description).join(', ') ||
            undefined
      }
    >
      <rect width={width} height={height} rx={8} fill={cardFill} />
      {!hideIcon && (
        <Icon
          x={9}
          y={(height - 18) / 2}
          width={18}
          height={18}
          color="#313849"
          aria-hidden="true"
        />
      )}
      <text
        visibility={hideName ? 'hidden' : undefined}
        x={nameX}
        y={height / 2}
        dominantBaseline="central"
        fontSize={nameFontSize}
        fontWeight={700}
        fill="#1c2029"
      >
        {fittedCardLabel(data.node.name, width, measure)}
      </text>
      {showTotals ? (
        <g className="node-totals" pointerEvents="none">
          {layoutTotals(data.totals, width, measure).map(
            ({ label, side, x }) => (
              <text
                key={side}
                x={x}
                y={height + totalLineHeight - 1}
                textAnchor={side === 'left' ? 'start' : 'end'}
                fontSize={totalFontSize}
                fill="#414755"
              >
                {label}
              </text>
            ),
          )}
        </g>
      ) : null}
    </svg>
  );
}
