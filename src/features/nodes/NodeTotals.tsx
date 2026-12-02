import {
  browserTextWidth,
  cardFont,
  layoutTotals,
  totalFontSize,
  totalLineHeight,
  type NodeTotal,
} from './sizing';

export function NodeTotals({
  totals,
  width,
}: {
  totals: NodeTotal[];
  width: number;
}) {
  if (!totals.length) return null;
  return (
    <div
      className="node-totals"
      style={{
        fontFamily: cardFont,
        fontSize: totalFontSize,
        lineHeight: `${totalLineHeight}px`,
      }}
    >
      {layoutTotals(totals, width, browserTextWidth).map(
        ({ side, label, description, x }) => (
          <span
            key={side}
            className="node-total nodrag nopan"
            data-side={side}
            style={{ left: x }}
            role="img"
            tabIndex={0}
            aria-label={description}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (
                event.key === 'Enter' ||
                event.key === ' ' ||
                event.key.startsWith('Arrow')
              )
                event.stopPropagation();
            }}
          >
            <span>{label}</span>
            <span className="node-total-tooltip" aria-hidden="true">
              {description}
            </span>
          </span>
        ),
      )}
    </div>
  );
}
