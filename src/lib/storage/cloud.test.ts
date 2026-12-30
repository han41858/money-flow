import { expect, test } from 'vitest';
import { example } from '../../app/example';
import { cloudPayloadLimit, encodeCloudDocument } from './cloud';
import { decodeDiagram } from './format';

test('valid PNG metadata is omitted when the flow already fills the payload limit', () => {
  const thumbnail =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l2sAAAAASUVORK5CYII=';
  const decode = (payload: ReturnType<typeof encodeCloudDocument>['payload']) =>
    JSON.parse(new TextDecoder().decode(payload.toUint8Array()));
  expect(
    decode(encodeCloudDocument(example, 1, thumbnail).payload).thumbnail,
  ).toBe(thumbnail);
  const withMemo = (memo: string) => ({
    ...example,
    edges: example.edges.map((edge, index) =>
      index === 0 ? { ...edge, memo } : edge,
    ),
  });
  const emptyMemo = encodeCloudDocument(withMemo(''), 1);
  const diagram = withMemo(
    'x'.repeat(cloudPayloadLimit - emptyMemo.payload.toUint8Array().length),
  );
  const original = encodeCloudDocument(diagram, 1).payload.toUint8Array();
  const saved = encodeCloudDocument(diagram, 1, thumbnail).payload;
  expect(original.length).toBe(cloudPayloadLimit);
  expect(Buffer.from(saved.toUint8Array()).equals(original)).toBe(true);
  expect(decode(saved)).not.toHaveProperty('thumbnail');
  expect(decodeDiagram(decode(saved))).toEqual(diagram);
});
