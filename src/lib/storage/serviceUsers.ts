import type { FirebaseApp } from 'firebase/app';
import {
  collection,
  doc,
  getFirestore,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  type DocumentData,
} from 'firebase/firestore';

export type ServiceRole = 'admin' | 'user';
export type ServiceApproval = ServiceRole | 'denied';
export type ServiceUser = {
  email: string;
  role: ServiceRole;
  enabled: boolean;
};
export type ServiceActor = { email: string; uid: string };
export type ServiceUserChange = Partial<Pick<ServiceUser, 'role' | 'enabled'>>;

export function normalizeServiceEmail(input: string) {
  const email = input.trim().toLowerCase();
  return email.length <= 254 && /^[^/@\s]+@[^/@\s]+[.][^/@\s]+$/u.test(email)
    ? email
    : null;
}

function serviceUser(
  email: string,
  data: DocumentData | undefined,
): ServiceUser | null {
  if (
    !data ||
    (data.role !== 'admin' && data.role !== 'user') ||
    typeof data.enabled !== 'boolean'
  )
    return null;
  return { email, role: data.role, enabled: data.enabled };
}

export function watchServiceApproval(
  app: FirebaseApp,
  email: string,
  next: (value: ServiceApproval) => void,
  error: (failure: unknown) => void,
) {
  return onSnapshot(
    doc(getFirestore(app), 'serviceUsers', email),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites)
        return;
      const account = serviceUser(email, snapshot.data());
      next(account?.enabled ? account.role : 'denied');
    },
    error,
  );
}

export function watchServiceUsers(
  app: FirebaseApp,
  next: (rows: ServiceUser[]) => void,
  error: (failure: unknown) => void,
) {
  return onSnapshot(
    collection(getFirestore(app), 'serviceUsers'),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites)
        return;
      const rows = snapshot.docs.flatMap((entry) => {
        const row = serviceUser(entry.id, entry.data());
        return row ? [row] : [];
      });
      next(rows.sort((a, b) => a.email.localeCompare(b.email)));
    },
    error,
  );
}

export class ServiceUserError extends Error {
  constructor(readonly issue: 'invalid' | 'duplicate' | 'self' | 'missing') {
    super(issue);
  }
}

function targetEmail(actor: ServiceActor, input: string) {
  const email = normalizeServiceEmail(input);
  if (!email) throw new ServiceUserError('invalid');
  if (email === normalizeServiceEmail(actor.email))
    throw new ServiceUserError('self');
  return email;
}

export async function registerServiceUser(
  app: FirebaseApp,
  actor: ServiceActor,
  input: string,
) {
  const email = targetEmail(actor, input);
  const db = getFirestore(app);
  const ref = doc(db, 'serviceUsers', email);
  await runTransaction(db, async (transaction) => {
    if ((await transaction.get(ref)).exists())
      throw new ServiceUserError('duplicate');
    transaction.set(ref, {
      role: 'user',
      enabled: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: actor.uid,
      updatedBy: actor.uid,
    });
  });
}

export async function changeServiceUser(
  app: FirebaseApp,
  actor: ServiceActor,
  input: string,
  { role, enabled }: ServiceUserChange,
) {
  const email = targetEmail(actor, input);
  const db = getFirestore(app);
  const ref = doc(db, 'serviceUsers', email);
  await runTransaction(db, async (transaction) => {
    if (!(await transaction.get(ref)).exists())
      throw new ServiceUserError('missing');
    transaction.update(ref, {
      ...(role !== undefined ? { role } : {}),
      ...(enabled !== undefined ? { enabled } : {}),
      updatedAt: serverTimestamp(),
      updatedBy: actor.uid,
    });
  });
}
