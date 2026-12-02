import { expect, test } from 'vitest';
import { example } from '../../app/example';
import { contrast, tint } from '../../lib/brands/palette';
import { institutions } from '../../lib/brands/registry';
import { describe } from './presentation';

for (const { id, name, color } of institutions) {
  test(`${name}의 밝은 노드 배경이 원색과 텍스트 대비를 유지한다`, () => {
    const { cardFill, color: baseColor } = describe(
      {
        id: 'node',
        type: 'account',
        name,
        institutionId: id,
        position: { x: 0, y: 0 },
      },
      example,
    );

    expect(baseColor).toBe(color);
    expect(contrast(cardFill, '#1c2029')).toBeGreaterThanOrEqual(4.5);
    expect(contrast(cardFill, '#313849')).toBeGreaterThanOrEqual(4.5);
    if (color !== '#ffbc00') {
      const previousFill = id === 'kakao' ? '#ebc638' : tint(color, 0.18);
      expect(contrast(cardFill, '#000000')).toBeGreaterThan(
        contrast(previousFill, '#000000'),
      );
    }
  });
}
