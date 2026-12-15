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

const priorityBadge = { center: 2, radius: 9, strokeWidth: 2 };

export const priorityBadgeOutset =
  priorityBadge.radius + priorityBadge.strokeWidth / 2 - priorityBadge.center;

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
  const { cardFill, cardStroke, Icon } = data.appearance;
  const { width, height } = size;
  const showTotals = !decorative && data.totals.length > 0;
  const priority = data.node.type === 'card' ? data.node.priority : undefined;
  return (
    <svg
      x={x}
      y={y}
      width={width}
      height={height}
      overflow={showTotals || priority !== undefined ? 'visible' : undefined}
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
      <rect
        x={0.5}
        y={0.5}
        width={width - 1}
        height={height - 1}
        rx={8}
        fill={cardFill}
        stroke={cardStroke}
      />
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
      {priority !== undefined && (
        <g className="node-priority-badge" pointerEvents="none">
          <circle
            cx={priorityBadge.center}
            cy={priorityBadge.center}
            r={priorityBadge.radius}
            fill="#243b64"
            stroke="#fff"
            strokeWidth={priorityBadge.strokeWidth}
          />
          <text
            x={priorityBadge.center}
            y={priorityBadge.center}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={11}
            fontWeight={700}
            fill="#fff"
          >
            {priority}
          </text>
        </g>
      )}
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
