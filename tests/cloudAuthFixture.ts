import { FirebaseError } from 'firebase/app';

export const browserLocalPersistence = {};
export const browserPopupRedirectResolver = {};
export class GoogleAuthProvider {}

const user = {
  uid: 'test-user',
  email: 'test@example.test',
  async getIdTokenResult() {
    return {
      signInProvider: 'google.com',
      claims: {
        email: 'Test@example.test',
        email_verified:
          localStorage.getItem('test-unverified-email') !== 'true',
      },
    };
  },
};
type TestUser = typeof user;
const storageKey = 'test-cloud-session';
const auth = {
  app: undefined as unknown,
  currentUser: null as TestUser | null,
};
let observer: ((value: TestUser | null) => void) | undefined;
let request:
  { resolve: () => void; reject: (error: FirebaseError) => void } | undefined;

export function initializeAuth(
  app: unknown,
  { persistence, popupRedirectResolver }: Record<string, unknown>,
) {
  if (
    persistence !== browserLocalPersistence ||
    popupRedirectResolver !== browserPopupRedirectResolver
  )
    throw new Error(
      'Expected locally persisted Firebase popup authentication.',
    );
  if (sessionStorage.getItem('test-auth-init-failure') === 'true')
    throw new Error('Test authentication initialization failed.');
  auth.app = app;
  return auth;
}

export function onAuthStateChanged(
  _auth: unknown,
  callback: (value: TestUser | null) => void,
) {
  observer = callback;
  document.documentElement.dataset.testAuthSubscribed = 'true';
  if (sessionStorage.getItem('test-auth-auto-restore') === 'true') {
    queueMicrotask(() => {
      if (observer === callback) restore();
    });
  }
  return () => {
    observer = undefined;
    delete document.documentElement.dataset.testAuthSubscribed;
  };
}

function changeSession(next: TestUser | null) {
  return new Promise<void>((resolve, reject) => {
    request = {
      resolve() {
        if (next) localStorage.setItem(storageKey, next.uid);
        else localStorage.removeItem(storageKey);
        auth.currentUser = next;
        observer?.(next);
        resolve();
      },
      reject,
    };
  });
}

export function signInWithPopup(_auth: unknown, provider: GoogleAuthProvider) {
  if (!(provider instanceof GoogleAuthProvider)) {
    throw new Error('Expected the Google provider.');
  }
  return changeSession(user);
}

export function signOut() {
  return changeSession(null);
}

function restore() {
  auth.currentUser =
    localStorage.getItem(storageKey) === user.uid ? user : null;
  observer?.(auth.currentUser);
}

if (typeof window !== 'undefined') {
  document.addEventListener('test-auth-restore', restore);
  document.addEventListener('test-auth-success', () => {
    if (!request) throw new Error('No authentication request is pending.');
    request.resolve();
    request = undefined;
  });
  document.addEventListener('test-auth-failure', (event) => {
    if (!request || !(event instanceof CustomEvent)) {
      throw new Error('No authentication request is pending.');
    }
    request.reject(
      new FirebaseError(event.detail, 'Test authentication error'),
    );
    request = undefined;
  });
}
