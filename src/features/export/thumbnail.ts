export const thumbnailMaxSide = 480;
export const thumbnailMaxBytes = 48 * 1024;

const pngPrefix = 'data:image/png;base64,';
const maxLength = pngPrefix.length + 4 * Math.ceil(thumbnailMaxBytes / 3);

export function readThumbnail(value: unknown): string | undefined {
  if (
    typeof value === 'string' &&
    value.length <= maxLength &&
    /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(value)
  ) {
    return value;
  }
}
