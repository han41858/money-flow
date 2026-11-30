import type { FirebaseApp } from 'firebase/app';
import type { Diagram } from '../src/types/diagram';
import type {
  CloudRole,
  CloudSnapshot,
  CloudStorage,
} from '../src/lib/storage/cloud';
import { Conflict } from '../src/lib/storage/database';

type TestRow = {
  diagram: Diagram;
  revision: number;
  fit: false;
  key?: string;
  role?: CloudRole;
};

export function watchCloudAccess(
  _app: FirebaseApp,
  _uid: string,
  next: (approved: boolean) => void,
) {
  const update = () =>
    next(localStorage.getItem('test-cloud-access') !== 'denied');
  document.addEventListener('test-cloud-access', update);
  update();
  return () => document.removeEventListener('test-cloud-access', update);
}

export function cloudStorage(_app: FirebaseApp, uid: string): CloudStorage {
  const key = `test-cloud-documents:${uid}`;
  const watchers = new Set<(snapshot: CloudSnapshot) => void>();
  const read = (): TestRow[] => JSON.parse(localStorage.getItem(key) ?? '[]');
  function snapshot(rows = read()) {
    return {
      entries: rows.map(({ diagram: { id, name, updatedAt }, key, role }) => ({
        id: key ?? id,
        name,
        updatedAt,
        role,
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
      if (!row) throw new Error('No such test document.');
      return {
        ...row,
        key: row.key ?? row.diagram.id,
        role: row.role ?? 'owner',
      };
    },
    async insert(diagram) {
      const row = {
        diagram,
        revision: 1,
        fit: false,
        key: diagram.id,
        role: 'owner',
      } as const;
      write([...read(), row]);
      return row;
    },
    async save(diagram, expected, key = diagram.id) {
      const actual = await revisionOf(key);
      if (actual !== expected) throw new Conflict(actual);
      const revision = expected + 1;
      write(
        read().map((row) =>
          (row.key ?? row.diagram.id) === key
            ? { ...row, diagram, revision }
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
    async changeMember() {
      throw new Error('Use the Firestore emulator for membership writes.');
    },
    watch(next) {
      watchers.add(next);
      next(snapshot());
      return () => watchers.delete(next);
    },
  };
}
