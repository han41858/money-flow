import { FirebaseError } from 'firebase/app';
import { expect, test } from 'vitest';
import { loginIssue } from './firebase';

test.each([
  ['auth/popup-closed-by-user', '취소되거나 거부', true],
  ['auth/cancelled-popup-request', '취소되거나 거부', true],
  ['auth/user-cancelled', '취소되거나 거부', true],
  ['auth/access-denied', '취소되거나 거부', true],
  ['auth/popup-blocked', '팝업을 허용', false],
  ['auth/network-request-failed', '네트워크에 연결할 수 없습니다', false],
  ['auth/unauthorized-domain', '관리자에게 문의', false],
  ['auth/operation-not-allowed', '관리자에게 문의', false],
  ['auth/invalid-api-key', '관리자에게 문의', false],
  ['auth/unknown', '다시 시도하세요', false],
])('%s에 맞는 안내와 취소 여부를 반환한다', (code, text, cancelled) => {
  expect(loginIssue(new FirebaseError(code, 'raw error'))).toEqual({
    text: expect.stringContaining(text),
    cancelled,
  });
});

test('알 수 없는 오류에는 기본 안내를 반환한다', () => {
  expect(loginIssue(new Error('raw error'))).toEqual({
    text: 'Google 로그인에 실패했습니다. 다시 시도하세요.',
    cancelled: false,
  });
});
