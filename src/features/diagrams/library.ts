import { create } from 'zustand';
import { editor } from '../editor/store';
import type { Diagram } from '../../types/diagram';
import * as db from '../../lib/storage/database';
import type {
  CloudRole,
  CloudSnapshot,
  CloudStorage,
  CloudSummary,
} from '../../lib/storage/cloud';
import {
  clearCloudDraft,
  readCloudDraft,
  retainCloudDraft,
} from '../../lib/storage/cloudDraft';
import { downloadBlob } from '../../lib/download';
import type { Invitation, InviteRole } from '../../lib/storage/cloudInvites';
import type { InviteLink } from '../sharing/inviteLink';
import {
  blankDiagram,
  copyDiagram,
  parseFile,
  serializeDiagram,
} from '../../lib/storage/format';

type View = Diagram['viewport'];
type LibraryState = {
  session: number;
  cloudUid: string | null;
  cloudRole: CloudRole | null;
  flowKey: string | null;
  ready: boolean;
  offline: boolean;
  saving: boolean;
  fit: boolean;
  entries: CloudSummary[];
  busy: boolean;
  dirty: boolean;
  conflict: { revision: number | null } | null;
  error: string;
};
export const useLibrary = create<LibraryState>(() => ({
  session: 0,
  cloudUid: null,
  cloudRole: null,
  flowKey: null,
  ready: false,
  offline: false,
  saving: false,
  fit: false,
  entries: [],
  busy: false,
  dirty: false,
  conflict: null,
  error: '',
}));
export function cloudSaveMessage({
  offline,
  saving,
  dirty,
  session,
  error,
  conflict,
  cloudRole,
}: LibraryState) {
  if (cloudRole === 'viewer') return '읽기 전용';
  if (offline) return '오프라인 · 변경사항은 연결 후 동기화됩니다.';
  if (conflict) return '자동 저장 일시 중지';
  if (saving) return '클라우드에 저장 중…';
  if (dirty) return error ? '저장되지 않은 변경 사항' : '저장 대기 중…';
  return session && !error ? '클라우드에 저장됨' : '';
}

const state = useLibrary.getState;
const update = useLibrary.setState;
let cloud: CloudStorage | null = null;
let unwatch: (() => void) | undefined;
let sessionCounter = 0;
let revision = 0;
const storage = () => cloud ?? db;
let change = 0;
let view: View = editor.current().viewport;
let modifiedAt = editor.current().updatedAt;
let loading = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let channel: BroadcastChannel | undefined;
let queue = Promise.resolve();

function enqueue<T>(work: () => Promise<T>) {
  const next = queue.then(work);
  queue = next.then(
    () => {},
    () => {},
  );
  return next;
}

function report(error: unknown) {
  if (error instanceof db.Conflict) {
    update({ conflict: { revision: error.revision }, error: '' });
  } else {
    const message =
      error instanceof DOMException && error.name === 'QuotaExceededError'
        ? '브라우저 저장 공간이 부족합니다. JSON 파일로 백업하거나 공간을 확보한 뒤 다시 시도하세요.'
        : error instanceof Error
          ? error.message
          : '알 수 없는 오류';
    update({ error: '작업을 완료할 수 없습니다. ' + message });
  }
}

function retainDraft() {
  if (!cloud || !state().dirty) return;
  try {
    retainCloudDraft(cloud.uid, {
      diagram: snapshot(),
      revision,
      key: state().flowKey ?? undefined,
    });
  } catch {
    update({
      error: '임시 저장 공간이 부족합니다. 현재 흐름을 JSON 파일로 백업하세요.',
    });
  }
}

function clearDraft() {
  if (cloud) clearCloudDraft(cloud.uid);
}

async function restoreDraft(current: CloudStorage) {
  const draft = readCloudDraft(current.uid);
  if (!draft) return;
  if (draft.key?.includes('/')) {
    const latest = await current.openDiagram(draft.key);
    if (latest.role === 'viewer') {
      activate(latest);
      return;
    }
    activate({ ...draft, fit: false, role: latest.role });
  } else activate({ ...draft, fit: false });
  update({ dirty: true });
  // The server transaction compares the recovered revision before writing.
  if (navigator.onLine) saveSoon();
}

function deactivate() {
  clearTimeout(timer);
  loading = true;
  try {
    editor.load(blankDiagram());
  } finally {
    loading = false;
  }
  view = editor.current().viewport;
  modifiedAt = editor.current().updatedAt;
  revision = 0;
  update({
    session: 0,
    flowKey: null,
    cloudRole: null,
    fit: false,
    dirty: false,
    conflict: null,
    error: '',
  });
}

// initialFailure receives a list subscription error that arrives before the
// first list snapshot; later errors are shown in the editor as before.
export function selectCloud(
  next: CloudStorage | null,
  initialFailure?: (error: unknown) => void,
) {
  listen();
  return enqueue(async () => {
    if (cloud?.uid === next?.uid) return;
    retainDraft();
    unwatch?.();
    unwatch = undefined;
    cloud = next;
    if (next) window.addEventListener('pagehide', retainDraft);
    else window.removeEventListener('pagehide', retainDraft);
    deactivate();
    update({
      cloudUid: next?.uid ?? null,
      entries: [],
      ready: false,
      offline: !navigator.onLine,
    });
    if (next) {
      watchCloud(next, initialFailure);
      try {
        await restoreDraft(next);
      } catch (error) {
        report(error);
      }
    }
  });
}

export function saveBeforeLeaving() {
  return action(async () => {
    if (!state().dirty) return;
    if (!cloud) {
      await flush();
      return;
    }

    if (!state().offline && !state().conflict) {
      try {
        await flush();
      } catch (error) {
        report(error);
      }
    }
    if (state().dirty) {
      // Do not leave if neither the server nor the browser retained the edit.
      retainCloudDraft(cloud.uid, {
        diagram: snapshot(),
        revision,
        key: state().flowKey ?? undefined,
      });
    }
  });
}

function watchCloud(
  current: CloudStorage,
  initialFailure?: (error: unknown) => void,
) {
  unwatch?.();
  let listed = false;
  unwatch = current.watch(
    (value) => {
      listed = true;
      void enqueue(async () => {
        if (cloud !== current) return;
        await checkCloudUpdate(current, value);
      }).catch(report);
    },
    (error, source) => {
      if (cloud !== current) return;
      if (!listed && source !== 'shared' && initialFailure) {
        initialFailure(error);
      } else report(error);
    },
    (online) => {
      if (cloud !== current) return;
      const offline = !online || !navigator.onLine;
      if (offline === state().offline) return;
      update({ offline });
      if (!offline && state().dirty) saveSoon();
    },
  );
}

async function checkCloudUpdate(
  current: CloudStorage,
  { entries, revisions, pending }: CloudSnapshot,
) {
  update({ entries, ready: true });
  const id = state().flowKey;
  if (!id || pending?.has(id)) return;
  if (id.includes('/')) {
    const role = entries.find((entry) => entry.id === id)?.role;
    if (!role) {
      retainDraft();
      deactivate();
      update({ error: '이 흐름의 접근 권한이 회수됐습니다.' });
      return;
    }
    if (role === 'viewer' && state().cloudRole === 'editor') {
      retainDraft();
      deactivate();
      activate(await current.openDiagram(id));
      return;
    }
    update({ cloudRole: role });
  }
  const announced = revisions.get(id);
  if (
    announced === revision ||
    (announced !== undefined && announced < revision)
  )
    return;
  const actual = await current.revisionOf(id);
  if (actual === revision) return;
  if (actual === null || state().dirty || state().conflict) {
    retainDraft();
    update({ conflict: { revision: actual } });
    return;
  }
  const row = await current.openDiagram(id);
  // A local edit may have happened while the newer document was fetched.
  if (state().dirty) {
    retainDraft();
    update({ conflict: { revision: row.revision } });
  } else activate(row);
}

function changed() {
  if (!state().session || loading || state().cloudRole === 'viewer') return;
  modifiedAt = new Date().toISOString();
  change++;
  update({ dirty: true });
  clearTimeout(timer);
  timer = setTimeout(saveSoon, cloud ? 450 : 250);
}

function saveSoon() {
  clearTimeout(timer);
  retainDraft();
  if (state().dirty && !state().conflict && (!cloud || !state().offline))
    void enqueue(flush).catch(report);
}

export function snapshot(): Diagram {
  return { ...editor.current(), updatedAt: modifiedAt, viewport: { ...view } };
}

function advertise(id: string) {
  if (!cloud) channel?.postMessage(id);
}

async function refresh() {
  update({ entries: await storage().list(), ready: true });
}

async function flush() {
  const { dirty, conflict, flowKey, cloudRole } = state();
  if (conflict) throw new db.Conflict(conflict.revision);
  if (!dirty) return;
  const tick = change;
  const diagram = snapshot();
  update({ saving: true });
  try {
    revision = cloud
      ? await cloud.save(diagram, revision, flowKey ?? diagram.id)
      : await db.save(diagram, revision);
    if (tick === change) {
      clearDraft();
      update({ dirty: false, error: '' });
    } else retainDraft();
  } finally {
    update({ saving: false });
  }
  advertise(diagram.id);
  update((s) => ({
    entries: [
      {
        id: flowKey ?? diagram.id,
        name: diagram.name,
        updatedAt: diagram.updatedAt,
        role: cloudRole ?? undefined,
      },
      ...s.entries.filter((d) => d.id !== (flowKey ?? diagram.id)),
    ],
  }));
}

function activate(row: {
  diagram: Diagram;
  revision: number;
  fit: boolean;
  key?: string;
  role?: CloudRole;
}) {
  clearTimeout(timer);
  revision = row.revision;
  view = row.diagram.viewport;
  modifiedAt = row.diagram.updatedAt;
  loading = true;
  try {
    editor.load(row.diagram);
  } finally {
    loading = false;
  }
  update({
    session: ++sessionCounter,
    flowKey: row.key ?? row.diagram.id,
    cloudRole: cloud ? (row.role ?? 'owner') : null,
    dirty: false,
    fit: row.fit,
    conflict: null,
    error: '',
  });
}

async function checkRemote(id?: string) {
  if (cloud) return;
  if (!state().session) {
    await refresh();
    return;
  }
  const active = editor.current().id;
  if (!id || active === id) {
    const actual = await db.revisionOf(active);
    if (actual !== revision) {
      clearTimeout(timer);
      update({ conflict: { revision: actual } });
    }
  }
  await refresh();
}

async function action(work: () => Promise<void>) {
  if (state().busy) return false;
  update({ busy: true, error: '' });
  try {
    await enqueue(work);
    return true;
  } catch (e) {
    report(e);
    return false;
  } finally {
    update({ busy: false });
  }
}

let listening = false;

function listen() {
  if (listening) return;
  listening = true;
  editor.useDiagram.subscribe(changed);
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel('money-flow-diagrams');
    channel.onmessage = (e) => {
      if (typeof e.data === 'string')
        void enqueue(() => checkRemote(e.data)).catch(report);
    };
  }
  window.addEventListener(
    'focus',
    () => void enqueue(() => checkRemote()).catch(report),
  );
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveSoon();
    else void enqueue(() => checkRemote()).catch(report);
  });
  window.addEventListener('online', () => {
    update({ offline: false });
    if (cloud) {
      if (state().dirty) saveSoon();
      else void action(refresh);
    }
  });
  window.addEventListener('offline', () => {
    update({ offline: true });
    retainDraft();
  });
  window.addEventListener('pagehide', saveSoon);
  window.addEventListener('beforeunload', (e) => {
    if (state().dirty) {
      saveSoon();
      e.preventDefault();
      e.returnValue = '';
    }
  });
}

export async function start({ retryCloudError = true } = {}) {
  if (state().session) return true;
  listen();
  // The home must show a watch failure that arrived before its module loaded.
  if (cloud) return retryCloudError && state().error ? retrySave() : true;
  return action(async () => {
    await refresh();
    if (state().entries.length) return;
    const { row, first } = await db.restore(blankDiagram);
    await refresh();
    if (first) {
      activate(row);
      if (navigator.storage?.persist)
        void navigator.storage.persist().catch(() => {});
    }
  });
}

export function recordViewport(id: string, next: View, userInitiated: boolean) {
  if (
    id !== editor.current().id ||
    (view.x === next.x && view.y === next.y && view.zoom === next.zoom)
  )
    return;
  view = next;
  if (userInitiated || state().dirty) changed();
}

export function open(id: string) {
  return action(async () => {
    await flush();
    activate(await storage().openDiagram(id));
  });
}

function ownerInvites(id: string) {
  if (!cloud || state().cloudRole !== 'owner' || state().flowKey !== id)
    throw new Error('소유자만 초대를 관리할 수 있습니다.');
  return cloud.invites;
}

export async function listCloudInvitations(id: string) {
  return ownerInvites(id).list(id);
}

export function createCloudInvitation(
  id: string,
  email: string,
  role: InviteRole,
) {
  return enqueue(async () => {
    const invites = ownerInvites(id);
    await flush();
    await invites.create(id, email, role);
  });
}

export function changeCloudInvitation(
  id: string,
  invite: Invitation,
  role: InviteRole | null,
) {
  return enqueue(() => ownerInvites(id).change(id, invite, role));
}

export function acceptCloudInvitation(invite: InviteLink, email: string) {
  return action(async () => {
    if (!cloud) throw new Error('개인 클라우드에 연결되지 않았습니다.');
    await flush();
    const key = await cloud.invites.accept(invite, email);
    activate(await cloud.openDiagram(key));
  });
}

async function createFrom(diagram: Diagram) {
  activate(await storage().insert(diagram));
  advertise(diagram.id);
  if (!cloud) await refresh();
}

export function createBlank() {
  return action(async () => {
    await flush();
    await createFrom(blankDiagram());
  });
}

export function copyShared(diagram: Diagram) {
  listen();
  return action(async () => {
    await flush();
    await createFrom(copyDiagram(diagram, diagram.name + ' 복사본'));
  });
}

export function duplicate() {
  return action(async () => {
    const { cloudRole } = state();
    if (cloudRole && cloudRole !== 'owner')
      throw new Error('소유자만 흐름을 복제할 수 있습니다.');
    await flush();
    await createFrom(
      copyDiagram(snapshot(), editor.current().name + ' 복사본'),
    );
  });
}

export function importFile(file: File) {
  return action(async () => {
    const diagram = parseFile(await file.text());
    await flush();
    await createFrom(copyDiagram(diagram));
  });
}

export function rename(name: string) {
  return action(async () => {
    if (state().cloudRole === 'viewer')
      throw new Error('이 흐름은 읽기 전용입니다.');
    if (!name.trim()) throw new Error('다이어그램 이름을 입력하세요.');
    if (state().conflict) throw new db.Conflict(state().conflict!.revision);
    editor.rename(name);
    await flush();
  });
}

export function remove() {
  return action(async () => {
    const { cloudRole } = state();
    if (cloudRole && cloudRole !== 'owner')
      throw new Error('소유자만 흐름을 삭제할 수 있습니다.');
    if (!cloud) await flush();
    const id = editor.current().id;
    const next = await storage().removeDiagram(id, revision);
    if (cloud && state().dirty) clearDraft();
    if (next) activate(next);
    else deactivate();
    advertise(id);
    if (!cloud) await refresh();
  });
}

export function reloadLatest() {
  return action(async () => {
    const id = state().flowKey ?? editor.current().id;
    if ((await storage().revisionOf(id)) === null) {
      clearDraft();
      if (cloud) deactivate();
      else activate((await db.restore(blankDiagram)).row);
    } else {
      const latest = await storage().openDiagram(id);
      clearDraft();
      activate(latest);
    }
    await refresh();
  });
}

export function keepLocal(conflict: NonNullable<LibraryState['conflict']>) {
  return action(async () => {
    if (cloud || conflict.revision === null) {
      await createFrom(copyDiagram(snapshot()));
      clearDraft();
      return;
    }
    // Acknowledge only the displayed revision. A newer concurrent write triggers another conflict.
    revision = conflict.revision;
    update({ conflict: null, dirty: true });
    await flush();
  });
}

export function retrySave() {
  return action(async () => {
    if (cloud) watchCloud(cloud);
    await flush();
    await refresh();
  });
}

export function exportFile() {
  try {
    const diagram = snapshot();
    downloadBlob(
      new Blob([serializeDiagram(diagram)], { type: 'application/json' }),
      diagram.name + '.json',
    );
  } catch (e) {
    report(e);
  }
}
