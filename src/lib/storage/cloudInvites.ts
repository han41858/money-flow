import {
  collection,
  doc,
  getDocsFromServer,
  runTransaction,
  type Firestore,
} from 'firebase/firestore';
import type { InviteLink } from '../../features/sharing/inviteLink';

export type InviteRole = 'editor' | 'viewer';
export type Invitation = {
  email: string;
  token: string;
  role: InviteRole;
  memberId: string;
  sharingKey: string;
};

export function normalizeInviteEmail(input: string) {
  const email = input.trim().toLowerCase();
  if (email.length > 254 || !/^[^/@\s]+@[^/@\s]+\.[^/@\s]+$/.test(email))
    throw new Error('Google 계정의 이메일 주소를 확인하세요.');
  return email;
}

export function cloudInvites(db: Firestore, uid: string) {
  const diagram = (ownerId: string, id: string) =>
    doc(db, 'users', ownerId, 'diagrams', id);
  const invitation = (ownerId: string, id: string, email: string) =>
    doc(diagram(ownerId, id), 'invitations', email);
  const membership = (memberId: string, ownerId: string, id: string) =>
    doc(db, 'users', memberId, 'diagramMemberships', ownerId + ':' + id);
  const invalidLink = () =>
    new Error('사용할 수 없는 초대입니다. 링크와 로그인 계정을 확인하세요.');
  async function list(id: string): Promise<Invitation[]> {
    const rows = await getDocsFromServer(
      collection(diagram(uid, id), 'invitations'),
    );
    return rows.docs.map((row) => {
      const { token, role, memberId, sharingKey } = row.data();
      return { email: row.id, token, role, memberId, sharingKey };
    });
  }
  async function change(
    id: string,
    invite: Invitation,
    role: InviteRole | null,
    deleting = false,
  ) {
    const ref = invitation(uid, id, invite.email);
    await runTransaction(db, async (tx) => {
      const row = await tx.get(ref);
      const current = row.data();
      if (!current && deleting) return;
      if (!current || current.token !== invite.token) throw invalidLink();
      const grant = current.memberId
        ? membership(current.memberId, uid, id)
        : null;
      if (role === null) {
        if (grant) {
          const existing = await tx.get(grant);
          if (existing.exists()) tx.delete(grant);
        }
        tx.delete(ref);
      } else {
        if (grant) tx.update(grant, { role });
        tx.update(ref, { role });
      }
    });
  }
  return {
    list,
    async create(id: string, input: string, role: InviteRole) {
      const email = normalizeInviteEmail(input);
      const ref = diagram(uid, id);
      const inviteRef = invitation(uid, id, email);
      const token = crypto.randomUUID();
      const newSharingKey = crypto.randomUUID();
      await runTransaction(db, async (tx) => {
        const parent = await tx.get(ref);
        const existing = await tx.get(inviteRef);
        if (!parent.exists()) throw new Error('이미 삭제된 다이어그램입니다.');
        if (existing.exists())
          throw new Error('이미 초대했거나 공유 중인 이메일입니다.');
        const sharingKey = parent.data().sharingKey ?? newSharingKey;
        if (!parent.data().sharingKey) tx.update(ref, { sharingKey });
        tx.set(inviteRef, { token, role, sharingKey, memberId: '' });
      });
    },
    change,
    async clearForDeletion(id: string) {
      for (const invite of await list(id)) await change(id, invite, null, true);
    },
    async accept(link: InviteLink, input: string) {
      const email = normalizeInviteEmail(input);
      const ref = invitation(link.ownerId, link.diagramId, email);
      const grant = membership(uid, link.ownerId, link.diagramId);
      await runTransaction(db, async (tx) => {
        const current = (await tx.get(ref)).data();
        if (!current || current.token !== link.token) throw invalidLink();
        if (current.memberId === uid) return;
        if (current.memberId || (await tx.get(grant)).exists())
          throw invalidLink();
        tx.update(ref, { memberId: uid });
        tx.set(grant, {
          ownerId: link.ownerId,
          diagramId: link.diagramId,
          sharingKey: current.sharingKey,
          role: current.role,
          inviteEmail: email,
          inviteToken: link.token,
        });
      });
      return link.ownerId + '/' + link.diagramId;
    },
  };
}
