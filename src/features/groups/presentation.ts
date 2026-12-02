import { strokeColor } from '../../lib/brands/palette';

export const groupColors = ['#e4f2e7', '#e4effa', '#f7e5ee', '#f8f2e4'];

export function groupAppearance(color: string) {
  const channels = [1, 3, 5].map((index) =>
    parseInt(color.slice(index, index + 2), 16),
  );
  const darkest = Math.min(...channels);
  const span = Math.max(...channels) - darkest;
  const base = Math.min(240, Math.max(228, darkest));
  // Lift dark colors without changing their hue. Compress the channel spread
  // uniformly when needed, rather than clipping individual channels.
  const scale = span > 0 ? Math.min(1, (252 - base) / span) : 1;
  const fill =
    '#' +
    channels
      .map((channel) =>
        Math.round(base + (channel - darkest) * scale)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('');
  // Contrast against the darkest permitted fill, including a parent group.
  return { fill, outline: strokeColor(fill, '#e4e4e4') };
}
