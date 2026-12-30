import type { Diagram } from '../../types/diagram';
import type { NodeSizes } from '../groups/geometry';
import { browserTextWidth } from '../nodes/sizing';
import { downloadBlob } from '../../lib/download';
import { thumbnailMaxBytes, thumbnailMaxSide } from './thumbnail';

async function sceneBlob(
  diagram: Diagram,
  sizes?: NodeSizes,
  maxSide?: number,
  includeSummary = false,
) {
  const { renderSvg } = await import('./scene');
  return new Blob(
    [renderSvg(diagram, sizes, browserTextWidth, maxSide, includeSummary)],
    {
      type: 'image/svg+xml;charset=utf-8',
    },
  );
}

async function rasterize(svg: Blob, scale: number) {
  const url = URL.createObjectURL(svg);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('PNG 이미지를 만들 수 없습니다.');
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/png'),
    );
    if (!png) throw new Error('PNG 이미지가 너무 큽니다. SVG로 저장하세요.');
    return png;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function exportImage(
  diagram: Diagram,
  sizes: NodeSizes,
  format: 'svg' | 'png',
  includeSummary: boolean,
) {
  const svg = await sceneBlob(diagram, sizes, undefined, includeSummary);
  if (format === 'svg') {
    downloadBlob(svg, diagram.name + '.svg');
    return;
  }
  downloadBlob(await rasterize(svg, 2), diagram.name + '.png');
}

export async function createThumbnail(diagram: Diagram) {
  const svg = await sceneBlob(diagram, undefined, thumbnailMaxSide);
  let png = await rasterize(svg, 1);
  if (png.size > thumbnailMaxBytes) {
    png = await rasterize(svg, 2 / 3);
  }
  if (png.size > thumbnailMaxBytes) return undefined;
  return new Promise<string | undefined>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : undefined);
    };
    reader.onerror = () => reject(reader.error);
    reader.onabort = () => resolve(undefined);
    reader.readAsDataURL(png);
  });
}
