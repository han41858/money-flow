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
  type DocumentData,
} from 'firebase/firestore';
import type { Diagram } from '../../types/diagram';
import { Conflict, type Summary } from './database';
import { decodeDiagram } from './format';

export const cloudPayloadLimit = 850 * 1024;
const encoder = new TextEncoder();

export function encodeCloudDocument(diagram: Diagram, revision: number) {
  const checked = decodeDiagram(diagram);
  const payload = encoder.encode(JSON.stringify(checked));
  if (payload.byteLength > cloudPayloadLimit)
    throw new Error('이 흐름이 클라우드 문서 크기 한도를 초과했습니다.');
  if (encoder.encode(checked.name).byteLength > 1024)
    throw new Error('클라우드에 저장할 흐름 이름이 너무 깁니다.');
  return {
    name: checked.name,
    updatedAt: checked.updatedAt,
    schemaVersion: checked.schemaVersion,
    revision,
    payload: Bytes.fromUint8Array(payload),
  };
}

function decodeCloudDocument(id: string, data: DocumentData) {
  if (
    !(data.payload instanceof Bytes) ||
    !Number.isSafeInteger(data.revision) ||
    data.revision < 1
  )
    throw new Error('클라우드에 저장된 흐름의 형식이 올바르지 않습니다.');
  const diagram = decodeDiagram(
    JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(
        data.payload.toUint8Array(),
      ),
    ),
  );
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
  entries: Summary[];
  revisions: Map<string, number>;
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
  const reference = (id: string) => doc(flows, id);
  function summarize(
    rows: { id: string; data(): DocumentData }[],
  ): CloudSnapshot {
    const entries = [];
    const revisions = new Map<string, number>();
    for (const row of rows) {
      const { name, updatedAt, revision } = row.data();
      if (
        typeof name !== 'string' ||
        typeof updatedAt !== 'string' ||
        !Number.isSafeInteger(revision) ||
        revision < 1
      )
        continue;
      entries.push({ id: row.id, name, updatedAt });
      revisions.set(row.id, revision);
    }
    entries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { entries, revisions };
  }
  function requireConnection() {
    if (navigator.onLine === false)
      throw new Error('오프라인입니다. 연결 후 다시 시도하세요.');
  }
  return {
    uid,
    async list() {
      requireConnection();
      return summarize((await getDocsFromServer(flows)).docs).entries;
    },
    async openDiagram(id: string) {
      requireConnection();
      const row = await getDocFromServer(reference(id));
      if (!row.exists()) throw new Error('이미 삭제된 다이어그램입니다.');
      return decodeCloudDocument(row.id, row.data());
    },
    async insert(diagram: Diagram) {
      requireConnection();
      const data = encodeCloudDocument(diagram, 1);
      const ref = reference(diagram.id);
      await runTransaction(db, async (tx) => {
        const old = await tx.get(ref);
        if (old.exists()) throw new Conflict(old.data().revision);
        tx.set(ref, data);
      });
      return { diagram, revision: 1, fit: false };
    },
    async save(diagram: Diagram, expected: number) {
      requireConnection();
      const ref = reference(diagram.id);
      const data = encodeCloudDocument(diagram, expected + 1);
      return runTransaction(db, async (tx) => {
        const old = await tx.get(ref);
        const actual = old.exists() ? old.data().revision : null;
        if (actual !== expected) throw new Conflict(actual);
        decodeCloudDocument(old.id, old.data()!);
        tx.set(ref, data);
        return data.revision;
      });
    },
    async removeDiagram(id: string, expected: number) {
      requireConnection();
      const ref = reference(id);
      await runTransaction(db, async (tx) => {
        const old = await tx.get(ref);
        const actual = old.exists() ? old.data().revision : null;
        if (actual !== expected) throw new Conflict(actual);
        tx.delete(ref);
      });
      return null;
    },
    async revisionOf(id: string) {
      requireConnection();
      const row = await getDocFromServer(reference(id));
      return row.exists() ? (row.data().revision as number) : null;
    },
    watch(
      next: (snapshot: CloudSnapshot) => void,
      error: (failure: Error) => void,
      connection?: (online: boolean) => void,
    ) {
      let seenServer = false;
      return onSnapshot(
        flows,
        { includeMetadataChanges: true },
        (snapshot) => {
          if (snapshot.metadata.fromCache) {
            if (seenServer) connection?.(false);
            return;
          }
          seenServer = true;
          connection?.(true);
          if (!snapshot.metadata.hasPendingWrites)
            next(summarize(snapshot.docs));
        },
        error,
      );
    },
  };
}

export type CloudStorage = ReturnType<typeof cloudStorage>;
