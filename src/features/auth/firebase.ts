import { FirebaseError, initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  initializeAuth,
} from 'firebase/auth';

const apiKey = (
  import.meta.env.VITE_FIREBASE_API_KEY as string | undefined
)?.trim();
const authDomain = (
  import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined
)?.trim();
const projectId = (
  import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined
)?.trim();
const appId = (
  import.meta.env.VITE_FIREBASE_APP_ID as string | undefined
)?.trim();

export const firebaseConfigured = Boolean(
  apiKey && authDomain && projectId && appId,
);

export function cloudAuth() {
  const app = initializeApp(
    { apiKey, authDomain, projectId, appId },
    'money-flow-cloud',
  );
  return initializeAuth(app, {
    persistence: browserLocalPersistence,
    popupRedirectResolver: browserPopupRedirectResolver,
  });
}

export function loginIssue(error: unknown): {
  text: string;
  cancelled: boolean;
} {
  const code = error instanceof FirebaseError ? error.code : '';
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
    case 'auth/user-cancelled':
    case 'auth/access-denied':
      return {
        text: 'Google 로그인이 취소되거나 거부되었습니다.',
        cancelled: true,
      };
    case 'auth/popup-blocked':
      return {
        text: '브라우저가 로그인 창을 차단했습니다. 팝업을 허용한 뒤 다시 시도하세요.',
        cancelled: false,
      };
    case 'auth/network-request-failed':
      return {
        text: '네트워크에 연결할 수 없습니다. 연결을 확인한 뒤 다시 시도하세요.',
        cancelled: false,
      };
    case 'auth/unauthorized-domain':
    case 'auth/operation-not-allowed':
    case 'auth/invalid-api-key':
      return {
        text: '이 환경에서 Google 로그인을 사용할 수 없습니다. 관리자에게 문의하세요.',
        cancelled: false,
      };
    default:
      return {
        text: 'Google 로그인에 실패했습니다. 다시 시도하세요.',
        cancelled: false,
      };
  }
}
