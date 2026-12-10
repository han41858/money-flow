import type { FirebaseApp } from 'firebase/app';

// Keep the reproduction fixture type-checkable without the product module.
type ServiceRole = 'admin' | 'user';
type ServiceApproval = ServiceRole | 'denied';

type ServiceActor = {
  uid: string;
  email: string;
};

type ServiceUser = {
  email: string;
  role: ServiceRole;
  enabled: boolean;
};

type ServiceUserChange = Partial<Pick<ServiceUser, 'role' | 'enabled'>>;

export function normalizeServiceEmail(input: string) {
  const email = input.trim().toLowerCase();
  return email.length <= 254 && /^[^/@\s]+@[^/@\s]+[.][^/@\s]+$/u.test(email)
    ? email
    : null;
}

export function watchServiceApproval(
  _app: FirebaseApp,
  { email }: ServiceActor,
  next: (value: ServiceApproval) => void,
  error: (failure: Error) => void,
) {
  if (email !== 'test@example.test')
    throw new Error('Expected the normalized token email.');

  const update = () => {
    const access = localStorage.getItem('test-cloud-access');
    if (access === 'pending') return;
    if (access === 'failed') {
      error(new Error('Test cloud access check failed.'));
      return;
    }
    if (access === 'firebase-failed') {
      // The message holds private details that must not be shown or logged.
      error(
        Object.assign(
          new Error(
            'Missing permission for cloudAccess/test-user test@example.test',
          ),
          { code: 'permission-denied' },
        ),
      );
      return;
    }
    const role = localStorage.getItem('test-service-role');
    next(access === 'denied' ? 'denied' : role === 'admin' ? 'admin' : 'user');
  };
  if (localStorage.getItem('test-cloud-access') === 'throw') {
    throw new Error('Test cloud access subscription failed for test-user.');
  }
  document.addEventListener('test-cloud-access', update);
  update();
  return () => document.removeEventListener('test-cloud-access', update);
}

const key = 'test-service-users';
const event = 'test-service-users-changed';
function accounts(): ServiceUser[] {
  return JSON.parse(localStorage.getItem(key) ?? '[]');
}

function save(rows: ServiceUser[]) {
  localStorage.setItem(key, JSON.stringify(rows));
  document.dispatchEvent(new Event(event));
}

export function watchServiceUsers(
  _app: FirebaseApp,
  next: (rows: ServiceUser[]) => void,
) {
  const update = () =>
    next([
      { email: 'test@example.test', role: 'admin', enabled: true },
      ...accounts(),
    ]);
  document.addEventListener(event, update);
  update();
  return () => document.removeEventListener(event, update);
}

export class ServiceUserError extends Error {
  constructor(readonly issue: 'invalid' | 'duplicate' | 'self' | 'missing') {
    super(issue);
  }
}

export async function registerServiceUser(
  _app: FirebaseApp,
  actor: ServiceActor,
  input: string,
) {
  const email = normalizeServiceEmail(input);
  if (!email) throw new ServiceUserError('invalid');
  if (email === actor.email) throw new ServiceUserError('self');
  const rows = accounts();
  if (rows.some((row) => row.email === email))
    throw new ServiceUserError('duplicate');
  save([...rows, { email, role: 'user', enabled: true }]);
}

export async function changeServiceUser(
  _app: FirebaseApp,
  actor: ServiceActor,
  email: string,
  change: ServiceUserChange,
) {
  if (email === actor.email) throw new ServiceUserError('self');
  save(
    accounts().map((row) =>
      row.email === email ? { ...row, ...change } : row,
    ),
  );
}
