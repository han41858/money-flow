import type { FirebaseApp } from 'firebase/app';
import type { Diagram } from '../src/types/diagram';
import type {
  CloudRole,
  CloudSnapshot,
  CloudStorage,
} from '../src/lib/storage/cloud';
import type { Invitation } from '../src/lib/storage/cloudInvites';
import { Conflict } from '../src/lib/storage/conflict';
import { decodeDiagram } from '../src/lib/storage/format';

import * as cloudDocument from '../src/lib/storage/cloud';

async function storedThumbnail(diagram: Diagram, revision: number) {
  // Older baselines may not export prepareCloudDocument.
  const prepare = Reflect.get(cloudDocument, 'prepareCloudDocument') as
    | ((
        diagram: Diagram,
        revision: number,
      ) => Promise<ReturnType<typeof cloudDocument.encodeCloudDocument>>)
    | undefined;
  if (!prepare) return undefined;
  const { payload } = await prepare(diagram, revision);
  const thumbnail: unknown = JSON.parse(
    new TextDecoder().decode(payload.toUint8Array()),
  ).thumbnail;
  return typeof thumbnail === 'string' ? thumbnail : undefined;
}

type TestRow = {
  diagram: Diagram;
  revision: number;
  fit: boolean;
  key?: string;
  role?: CloudRole;
  thumbnail?: string;
};

export function watchCloudAccess(
  _app: FirebaseApp,
  _uid: string,
  next: (approved: boolean) => void,
  error: (failure: Error) => void,
) {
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
    next(access !== 'denied');
  };
  if (localStorage.getItem('test-cloud-access') === 'throw') {
    throw new Error('Test cloud access subscription failed for test-user.');
  }
  document.addEventListener('test-cloud-access', update);
  update();
  return () => document.removeEventListener('test-cloud-access', update);
}

export function cloudStorage(app: FirebaseApp, uid: string): CloudStorage {
  if (localStorage.getItem('test-cloud-storage') === 'failed') {
    throw Object.assign(
      new Error(`Test cloud storage failed for users/${uid}.`),
      { code: 'failed-precondition' },
    );
  }
  const store = fixtureStorage(app, uid);
  return {
    ...store,
    watch(next, error, connection) {
      if (localStorage.getItem('test-cloud-storage') === 'list-failed') {
        // Approval succeeds, then the first list subscription is rejected.
        const timer = setTimeout(() =>
          error(
            Object.assign(
              new Error(`Missing permission for users/${uid}/diagrams.`),
              { code: 'permission-denied' },
            ),
          ),
        );
        return () => clearTimeout(timer);
      }
      if (localStorage.getItem('test-cloud-storage') === 'shared-failed') {
        // One shared flow fails before the owned list arrives.
        error(
          Object.assign(new Error('Test shared flow failure.'), {
            code: 'unavailable',
          }),
          'shared',
        );
        let stopList = () => {};
        const timer = setTimeout(() => {
          stopList = store.watch(next, error, connection);
        });
        return () => {
          clearTimeout(timer);
          stopList();
        };
      }
      let active = true;
      const stop = store.watch(next, error, connection);
      function onStorage(event: StorageEvent) {
        if (event.key !== `test-cloud-documents:${uid}`) return;
        void store
          .list()
          .then(async (entries) => {
            const revisions = new Map<string, number>();
            for (const { id } of entries) {
              const revision = await store.revisionOf(id);
              if (revision !== null) revisions.set(id, revision);
            }
            if (active) next({ entries, revisions });
          })
          .catch((failure: Error) => {
            if (active) error(failure);
          });
      }
      window.addEventListener('storage', onStorage);
      return () => {
        active = false;
        window.removeEventListener('storage', onStorage);
        stop();
      };
    },
  };
}

function fixtureStorage(_app: FirebaseApp, uid: string): CloudStorage {
  const key = `test-cloud-documents:${uid}`;
  const watchers = new Set<(snapshot: CloudSnapshot) => void>();
  const read = (): TestRow[] => JSON.parse(localStorage.getItem(key) ?? '[]');
  function snapshot(rows = read()) {
    return {
      entries: rows.map(({ diagram, key, role, thumbnail, revision }) => ({
        id: key ?? diagram.id,
        name: diagram.name,
        updatedAt: diagram.updatedAt,
        role,
        thumbnail,
        previewSource: { revision, readDiagram: () => diagram },
      })),
      revisions: new Map(
        rows.map(({ diagram, revision, key }) => [key ?? diagram.id, revision]),
      ),
    };
  }
  function write(rows: TestRow[]) {
    localStorage.setItem(key, JSON.stringify(rows));
    for (const notify of watchers) notify(snapshot(rows));
  }
  async function revisionOf(id: string) {
    return (
      read().find(({ diagram, key }) => (key ?? diagram.id) === id)?.revision ??
      null
    );
  }
  return {
    uid,
    revisionOf,
    async list() {
      return snapshot().entries;
    },
    async openDiagram(id) {
      const row = read().find(({ diagram, key }) => (key ?? diagram.id) === id);
      if (!row) {
        if (id.includes('/')) {
          throw Object.assign(new Error('No access to this test document.'), {
            code: 'permission-denied',
          });
        }
        throw new Error('No such test document.');
      }
      return {
        ...row,
        diagram: decodeDiagram(row.diagram),
        key: row.key ?? row.diagram.id,
        role: row.role ?? 'owner',
      };
    },
    async insert(diagram) {
      const row = {
        diagram,
        thumbnail: await storedThumbnail(diagram, 1),
        revision: 1,
        fit: false,
        key: diagram.id,
        role: 'owner',
      } as const;
      write([...read(), row]);
      return row;
    },
    async save(diagram, expected, key = diagram.id) {
      if (sessionStorage.getItem('test-cloud-save-quota') === 'true') {
        sessionStorage.removeItem('test-cloud-save-quota');
        throw new DOMException('Test quota', 'QuotaExceededError');
      }
      const revision = expected + 1;
      const thumbnail = await storedThumbnail(diagram, revision);
      const actual = await revisionOf(key);
      if (actual !== expected) throw new Conflict(actual);
      write(
        read().map((row) =>
          (row.key ?? row.diagram.id) === key
            ? { ...row, diagram, revision, thumbnail }
            : row,
        ),
      );
      return revision;
    },
    async removeDiagram(id, expected) {
      const actual = await revisionOf(id);
      if (actual !== expected) throw new Conflict(actual);
      write(read().filter(({ diagram }) => diagram.id !== id));
      return null;
    },
    invites: {
      async clearForDeletion() {},
      async list(id) {
        return JSON.parse(
          localStorage.getItem(`test-invitations:${id}`) ?? '[]',
        ) as Invitation[];
      },
      async create(id, input, role) {
        const email = input.trim().toLowerCase();
        const rows = await this.list(id);
        if (rows.some((row) => row.email === email))
          throw new Error('이미 초대했거나 공유 중인 이메일입니다.');
        rows.push({
          email,
          role,
          token: crypto.randomUUID(),
          memberId: '',
          sharingKey: 'fixture',
        });
        localStorage.setItem(`test-invitations:${id}`, JSON.stringify(rows));
      },
      async change(id, invite, role) {
        const rows = (await this.list(id)).filter(
          (row) => row.token !== invite.token,
        );
        if (role) rows.push({ ...invite, role });
        localStorage.setItem(`test-invitations:${id}`, JSON.stringify(rows));
      },
      async accept({ ownerId, diagramId, token }, email) {
        const row = (await this.list(diagramId)).find(
          (row) => row.token === token && row.email === email,
        );
        if (!row) throw new Error('No matching test invitation.');
        return ownerId + '/' + diagramId;
      },
    },
    watch(next, error) {
      if (sessionStorage.getItem('test-hold-cloud-list') !== 'true') {
        watchers.add(next);
        next(snapshot());
        return () => watchers.delete(next);
      }

      const signal = document.documentElement.dataset;
      function stopWaiting() {
        delete signal.testCloudListPending;
        document.removeEventListener('test-cloud-list-ready', release);
        document.removeEventListener('test-cloud-list-failed', fail);
      }
      function release() {
        stopWaiting();
        watchers.add(next);
        next(snapshot());
      }
      function fail() {
        stopWaiting();
        error(new Error('Test cloud list failure'));
      }
      document.addEventListener('test-cloud-list-ready', release);
      document.addEventListener('test-cloud-list-failed', fail);
      signal.testCloudListPending = 'true';
      return () => {
        stopWaiting();
        watchers.delete(next);
      };
    },
  };
}
