import type { FirebaseApp } from 'firebase/app';
import {
  Bytes,
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  getFirestore,
  onSnapshot,
  runTransaction,
  type DocumentSnapshot,
  type DocumentData,
} from 'firebase/firestore';
import type { Diagram } from '../../types/diagram';
import { Conflict } from './conflict';
import { decodeDiagram } from './format';
import { cloudInvites } from './cloudInvites';
import { readThumbnail } from '../../features/export/thumbnail';

export const cloudPayloadLimit = 850 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export type CloudRole = 'owner' | 'editor' | 'viewer';
export type CloudPreviewSource = {
  revision: number;
  readDiagram: () => Diagram;
};
export type CloudSummary = Pick<Diagram, 'id' | 'name' | 'updatedAt'> & {
  role?: CloudRole;
  thumbnail?: string;
  previewSource?: CloudPreviewSource;
};
type Member = {
  ownerId: string;
  diagramId: string;
  sharingKey: string;
  role: 'editor' | 'viewer';
};

function member(data: DocumentData | undefined): Member | null {
  if (
    !data ||
    typeof data.ownerId !== 'string' ||
    typeof data.diagramId !== 'string' ||
    typeof data.sharingKey !== 'string' ||
    (data.role !== 'editor' && data.role !== 'viewer')
  )
    return null;
  return {
    ownerId: data.ownerId,
    diagramId: data.diagramId,
    sharingKey: data.sharingKey,
    role: data.role,
  };
}

function summarize(
  rows: { id: string; data(): DocumentData; role?: CloudRole }[],
): CloudSnapshot {
  const entries: CloudSummary[] = [];
  const revisions = new Map<string, number>();
  for (const row of rows) {
    const { name, updatedAt, revision, payload } = row.data();
    if (
      typeof name !== 'string' ||
      typeof updatedAt !== 'string' ||
      !Number.isSafeInteger(revision) ||
      revision < 1
    )
      continue;
    let thumbnail: string | undefined;
    let previewSource: CloudPreviewSource | undefined;
    try {
      if (payload instanceof Bytes) {
        const parsed = parseCloudPayload(payload);
        if (parsed && typeof parsed === 'object') {
          thumbnail = readThumbnail(parsed.thumbnail);
          delete parsed.thumbnail;
          previewSource = {
            revision,
            readDiagram: () => decodeDiagram(parsed),
          };
        }
      }
    } catch {
      // A preview is optional; an unreadable payload must not hide its card.
    }
    entries.push({
      id: row.id,
      name,
      updatedAt,
      role: row.role,
      thumbnail,
      previewSource,
    });
    revisions.set(row.id, revision);
  }
  entries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { entries, revisions };
}

function parseCloudPayload(payload: Bytes) {
  return JSON.parse(decoder.decode(payload.toUint8Array()));
}

export function encodeCloudDocument(
  diagram: Diagram,
  revision: number,
  thumbnail?: string,
) {
  const checked = decodeDiagram(diagram);
  const payload = encoder.encode(JSON.stringify(checked));
  if (payload.byteLength > cloudPayloadLimit)
    throw new Error('이 흐름이 클라우드 문서 크기 한도를 초과했습니다.');
  if (encoder.encode(checked.name).byteLength > 1024)
    throw new Error('클라우드에 저장할 흐름 이름이 너무 깁니다.');
  const preview = readThumbnail(thumbnail);
  const withPreview = preview
    ? encoder.encode(JSON.stringify({ ...checked, thumbnail: preview }))
    : undefined;
  return {
    name: checked.name,
    updatedAt: checked.updatedAt,
    schemaVersion: checked.schemaVersion,
    revision,
    payload: Bytes.fromUint8Array(
      withPreview && withPreview.byteLength <= cloudPayloadLimit
        ? withPreview
        : payload,
    ),
  };
}

export async function prepareCloudDocument(diagram: Diagram, revision: number) {
  const body = encodeCloudDocument(diagram, revision);
  if (typeof document === 'undefined') return body;
  let thumbnail: string | undefined;
  try {
    const { createThumbnail } = await import('../../features/export/image');
    thumbnail = await createThumbnail(diagram);
  } catch {
    // A failed preview must not prevent saving the flow itself.
  }
  return thumbnail ? encodeCloudDocument(diagram, revision, thumbnail) : body;
}

function decodeCloudDocument(id: string, data: DocumentData) {
  if (
    !(data.payload instanceof Bytes) ||
    !Number.isSafeInteger(data.revision) ||
    data.revision < 1
  )
    throw new Error('클라우드에 저장된 흐름의 형식이 올바르지 않습니다.');
  const payload = parseCloudPayload(data.payload);
  if (payload && typeof payload === 'object') delete payload.thumbnail;
  const diagram = decodeDiagram(payload);
  if (
    diagram.id !== id ||
    diagram.name !== data.name ||
    diagram.updatedAt !== data.updatedAt ||
    diagram.schemaVersion !== data.schemaVersion
  )
    throw new Error('클라우드 흐름의 저장 정보가 일치하지 않습니다.');
  return { diagram, revision: data.revision as number, fit: false };
}

export type CloudSnapshot = {
  entries: CloudSummary[];
  revisions: Map<string, number>;
  pending?: Set<string>;
};

export function watchCloudAccess(
  app: FirebaseApp,
  uid: string,
  next: (approved: boolean) => void,
  error: (failure: Error) => void,
) {
  return onSnapshot(
    doc(getFirestore(app), 'cloudAccess', uid),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites)
        next(snapshot.data()?.enabled === true);
    },
    error,
  );
}

export function cloudStorage(app: FirebaseApp, uid: string) {
  const db = getFirestore(app);
  const flows = collection(db, 'users', uid, 'diagrams');
  const memberships = collection(db, 'users', uid, 'diagramMemberships');
  const invites = cloudInvites(db, uid);
  const owned = (id: string) => doc(flows, id);
  const shared = (owner: string, id: string) =>
    doc(db, 'users', owner, 'diagrams', id);
  function reference(key: string) {
    const [owner, id] = key.split('/');
    return id === undefined ? owned(key) : shared(owner, id);
  }
  const isDenied = (error: unknown) =>
    (error as { code?: string })?.code === 'permission-denied';
  function sharedRow(row: DocumentSnapshot, access: Member) {
    const data = row.data();
    if (!data || data.sharingKey !== access.sharingKey) return [];
    return [
      {
        id: `${access.ownerId}/${access.diagramId}`,
        role: access.role,
        data: () => data,
      },
    ];
  }
  function requireConnection() {
    if (navigator.onLine === false)
      throw new Error('오프라인입니다. 연결 후 다시 시도하세요.');
  }
  return {
    uid,
    invites,
    async list() {
      requireConnection();
      const [own, grants] = await Promise.all([
        getDocsFromServer(flows),
        getDocsFromServer(memberships).catch((error: unknown) => {
          if (isDenied(error)) return null;
          throw error;
        }),
      ]);
      const others = await Promise.all(
        (grants?.docs ?? []).map(async (grant) => {
          const access = member(grant.data());
          if (!access) return [];
          try {
            const row = await getDocFromServer(
              shared(access.ownerId, access.diagramId),
            );
            return sharedRow(row, access);
          } catch (error) {
            if (isDenied(error)) return [];
            throw error;
          }
        }),
      );
      return summarize([...own.docs, ...others.flat()]).entries;
    },
    async openDiagram(id: string) {
      requireConnection();
      const ref = reference(id);
      const [owner, diagramId] = id.split('/');
      const [row, grant] = await Promise.all([
        getDocFromServer(ref),
        diagramId
          ? getDocFromServer(doc(memberships, `${owner}:${diagramId}`))
          : undefined,
      ]);
      if (!row.exists()) throw new Error('이미 삭제된 다이어그램입니다.');
      const data = row.data();
      const access = member(grant?.data());
      if (diagramId && (!access || access.sharingKey !== data.sharingKey))
        throw new Error('이 흐름을 열 수 있는 권한이 없습니다.');
      const role: CloudRole = access?.role ?? 'owner';
      return {
        ...decodeCloudDocument(row.id, data),
        key: id,
        role,
      };
    },
    async insert(diagram: Diagram) {
      requireConnection();
      const data = await prepareCloudDocument(diagram, 1);
      const ref = reference(diagram.id);
      await runTransaction(db, async (tx) => {
        const old = await tx.get(ref);
        if (old.exists()) throw new Conflict(old.data().revision);
        tx.set(ref, data);
      });
      return {
        diagram,
        revision: 1,
        fit: false,
        key: diagram.id,
        role: 'owner' as const,
      };
    },
    async save(diagram: Diagram, expected: number, key = diagram.id) {
      requireConnection();
      const ref = reference(key);
      const data = await prepareCloudDocument(diagram, expected + 1);
      return runTransaction(db, async (tx) => {
        const old = await tx.get(ref);
        const actual = old.exists() ? old.data().revision : null;
        if (actual !== expected) throw new Conflict(actual);
        decodeCloudDocument(old.id, old.data()!);
        tx.update(ref, data);
        return data.revision;
      });
    },
    async removeDiagram(id: string, expected: number) {
      requireConnection();
      const ref = reference(id);
      const shared = await runTransaction(db, async (tx) => {
        const old = await tx.get(ref);
        const data = old.data();
        const actual = data?.revision ?? null;
        if (actual !== expected) throw new Conflict(actual);
        if (!data?.sharingKey) {
          tx.delete(ref);
          return false;
        }
        if (!data.sharingClosed) tx.update(ref, { sharingClosed: true });
        return true;
      });
      if (shared) {
        await invites.clearForDeletion(id);
        await runTransaction(db, async (tx) => {
          const current = (await tx.get(ref)).data();
          if (!current) return;
          if (current.revision !== expected || !current.sharingClosed)
            throw new Conflict(current.revision);
          tx.delete(ref);
        });
      }
      return null;
    },
    async revisionOf(id: string) {
      requireConnection();
      const row = await getDocFromServer(reference(id));
      return row.exists() ? (row.data().revision as number) : null;
    },
    // error's source is 'shared' when one shared flow failed and the rest of
    // the list stays usable; list subscription errors have no source.
    watch(
      next: (snapshot: CloudSnapshot) => void,
      error: (failure: Error, source?: 'shared') => void,
      connection?: (online: boolean) => void,
    ) {
      let active = true;
      let ownRows: { id: string; data(): DocumentData }[] | undefined;
      let grantsReceived = false;
      const listeners = new Map<
        string,
        { access: Member; row?: DocumentSnapshot | null; stop?: () => void }
      >();
      function publish() {
        if (!active || !ownRows || !grantsReceived) return;
        const others = [...listeners.values()].flatMap(({ row, access }) =>
          row ? sharedRow(row, access) : [],
        );
        const pending = new Set(
          [...listeners.values()]
            .filter(({ row }) => row === undefined)
            .map(({ access }) => `${access.ownerId}/${access.diagramId}`),
        );
        next({ ...summarize([...ownRows, ...others]), pending });
      }
      const stopOwn = onSnapshot(
        flows,
        { includeMetadataChanges: true },
        (snapshot) => {
          if (snapshot.metadata.fromCache) {
            if (ownRows) connection?.(false);
            return;
          }
          connection?.(true);
          if (!snapshot.metadata.hasPendingWrites) {
            ownRows = snapshot.docs;
            publish();
          }
        },
        error,
      );
      const stopGrants = onSnapshot(
        memberships,
        { includeMetadataChanges: true },
        (snapshot) => {
          if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites)
            return;
          const activeKeys = new Set(snapshot.docs.map(({ id }) => id));
          for (const [key, listener] of listeners) {
            if (activeKeys.has(key)) continue;
            listener.stop?.();
            listeners.delete(key);
          }
          for (const row of snapshot.docs) {
            const access = member(row.data());
            if (!access) continue;
            const previous = listeners.get(row.id);
            if (
              previous &&
              previous.row !== null &&
              previous.access.sharingKey === access.sharingKey
            ) {
              previous.access = access;
              continue;
            }
            previous?.stop?.();
            const listener: {
              access: Member;
              row?: DocumentSnapshot | null;
              stop?: () => void;
            } = { access };
            listeners.set(row.id, listener);
            listener.stop = onSnapshot(
              shared(access.ownerId, access.diagramId),
              { includeMetadataChanges: true },
              (value) => {
                if (value.metadata.fromCache || value.metadata.hasPendingWrites)
                  return;
                listener.row = value;
                publish();
              },
              (failure) => {
                listener.row = null;
                if (!isDenied(failure)) error(failure, 'shared');
                publish();
              },
            );
          }
          grantsReceived = true;
          publish();
        },
        (failure) => {
          if (!isDenied(failure)) {
            error(failure);
            return;
          }
          // Deployments using the previous rules can still open owned flows.
          for (const listener of listeners.values()) listener.stop?.();
          listeners.clear();
          grantsReceived = true;
          publish();
        },
      );
      return () => {
        active = false;
        stopOwn();
        stopGrants();
        for (const listener of listeners.values()) listener.stop?.();
      };
    },
  };
}

export type CloudStorage = ReturnType<typeof cloudStorage>;
