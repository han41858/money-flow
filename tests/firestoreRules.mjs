import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initializeApp, deleteApp } from 'firebase/app';
import {
  Bytes,
  collection,
  connectFirestoreEmulator,
  deleteDoc,
  disableNetwork,
  doc,
  enableNetwork,
  getDocFromServer,
  getDocsFromServer,
  getFirestore,
  setDoc,
  terminate,
} from 'firebase/firestore';
import { createServer } from 'vite';

const projectId = 'demo-money-flow';
const emulator = env.FIRESTORE_EMULATOR_HOST;
if (!emulator || !/^127\.0\.0\.1:\d+$/.test(emulator))
  throw new Error('Run this test with the local demo Firestore emulator.');

test(
  '개인 흐름 규칙과 두 기기의 버전 충돌을 검증한다',
  { timeout: 30_000 },
  async (t) => {
    const vite = await createServer({
      configFile: false,
      appType: 'custom',
      server: { middlewareMode: true, watch: null, hmr: false },
    });
    t.after(() => vite.close());
    const {
      cloudStorage,
      cloudPayloadLimit,
      encodeCloudDocument,
      watchCloudAccess,
    } = await vite.ssrLoadModule('/src/lib/storage/cloud.ts');
    const { example } = await vite.ssrLoadModule('/src/app/example.ts');
    const [, port] = emulator.split(':');
    function device(name, uid) {
      const app = initializeApp({ projectId }, name);
      const db = getFirestore(app);
      connectFirestoreEmulator(
        db,
        '127.0.0.1',
        Number(port),
        uid ? { mockUserToken: { sub: uid } } : undefined,
      );
      t.after(async () => {
        await terminate(db);
        await deleteApp(app);
      });
      return { app, db, store: cloudStorage(app, uid ?? 'alice') };
    }
    async function setApproval(uid, enabled) {
      const response = await globalThis.fetch(
        `http://${emulator}/v1/projects/${projectId}/databases/(default)/documents/cloudAccess/${uid}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: 'Bearer owner',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            fields: { enabled: { booleanValue: enabled } },
          }),
        },
      );
      assert.equal(response.status, 200, await response.text());
    }
    await setApproval('alice', true);
    await setApproval('bob', true);
    await setApproval('blocked', false);
    const first = device('desktop', 'alice');
    const second = device('mobile', 'alice');
    const other = device('other', 'bob');
    const blocked = device('blocked', 'blocked');
    const unregistered = device('unregistered', 'unregistered');
    const guest = device('guest');
    const diagram = JSON.parse(JSON.stringify(example));
    diagram.id = randomUUID();
    diagram.viewport = { x: 23, y: -11, zoom: 0.75 };
    diagram.groups.push({
      ...diagram.groups[0],
      id: 'nested',
      parentId: diagram.groups[0].id,
    });
    diagram.nodes[0].groupId = 'nested';
    const path = `users/alice/diagrams/${diagram.id}`;
    const denied = { code: 'permission-denied' };
    const missingApproval = doc(unregistered.db, 'cloudAccess/unregistered');
    assert.equal((await getDocFromServer(missingApproval)).exists(), false);
    await assert.rejects(setDoc(missingApproval, { enabled: true }), denied);
    const ownApproval = doc(first.db, 'cloudAccess/alice');
    assert.equal((await getDocFromServer(ownApproval)).data().enabled, true);
    await assert.rejects(setDoc(ownApproval, { enabled: false }), denied);
    await assert.rejects(deleteDoc(ownApproval), denied);
    await assert.rejects(
      getDocFromServer(doc(other.db, 'cloudAccess/alice')),
      denied,
    );
    for (const client of [blocked, unregistered]) {
      await assert.rejects(client.store.list(), denied);
      await assert.rejects(client.store.insert(diagram), denied);
    }
    await first.store.insert(diagram);
    assert.deepEqual(
      (await second.store.openDiagram(diagram.id)).diagram,
      diagram,
    );
    assert.deepEqual(
      (await second.store.list()).map(({ id }) => id),
      [diagram.id],
    );

    const updateSeen = new Promise((resolve, reject) => {
      const unsubscribe = second.store.watch(({ revisions }) => {
        if (revisions.get(diagram.id) === 2) resolve();
      }, reject);
      t.after(unsubscribe);
    });
    await disableNetwork(first.db);
    const stale = { ...diagram, name: '오프라인 수정' };
    // The browser gate defers writes while offline. The SDK disableNetwork switch
    // controls listeners but does not prevent every transaction request.
    const navigator = globalThis.navigator;
    const previousOnline = Object.getOwnPropertyDescriptor(navigator, 'onLine');
    Object.defineProperty(navigator, 'onLine', {
      value: false,
      configurable: true,
    });
    try {
      await assert.rejects(first.store.save(stale, 1), /오프라인/);
    } finally {
      if (previousOnline)
        Object.defineProperty(navigator, 'onLine', previousOnline);
      else Reflect.deleteProperty(navigator, 'onLine');
    }

    const newer = { ...diagram, name: '모바일 수정' };
    assert.equal(await second.store.save(newer, 1), 2);
    await updateSeen;
    await enableNetwork(first.db);
    await assert.rejects(first.store.save(stale, 1), { revision: 2 });
    await assert.rejects(first.store.removeDiagram(diagram.id, 1), {
      revision: 2,
    });
    assert.equal(
      (await first.store.openDiagram(diagram.id)).diagram.name,
      newer.name,
    );

    for (const client of [other, guest]) {
      const ref = doc(client.db, path);
      await assert.rejects(getDocFromServer(ref), denied);
      await assert.rejects(
        setDoc(ref, encodeCloudDocument(diagram, 3)),
        denied,
      );
      await assert.rejects(deleteDoc(ref), denied);
    }
    assert.deepEqual(await other.store.list(), []);
    await assert.rejects(guest.store.list(), denied);
    const ownerRef = doc(first.db, path);
    await assert.rejects(
      setDoc(ownerRef, encodeCloudDocument(diagram, 2)),
      denied,
    );
    await assert.rejects(
      setDoc(ownerRef, {
        ...encodeCloudDocument(diagram, 3),
        payload: Bytes.fromUint8Array(new Uint8Array(cloudPayloadLimit + 1)),
      }),
      denied,
    );
    const revocationSeen = new Promise((resolve, reject) => {
      const unsubscribe = watchCloudAccess(
        first.app,
        'alice',
        (approved) => {
          if (!approved) resolve();
        },
        reject,
      );
      t.after(unsubscribe);
    });
    await setApproval('alice', false);
    await revocationSeen;
    await assert.rejects(first.store.list(), denied);
    await assert.rejects(first.store.openDiagram(diagram.id), denied);
    await assert.rejects(first.store.save(newer, 2), denied);
    await assert.rejects(deleteDoc(ownerRef), denied);
    await setApproval('alice', true);
    await second.store.removeDiagram(diagram.id, 2);
    assert.deepEqual(await first.store.list(), []);

    const shared = { ...diagram, id: randomUUID() };
    const sharedPath = `users/alice/diagrams/${shared.id}`;
    const sharedRef = doc(first.db, sharedPath);
    await first.store.insert(shared);
    const memberPath = `users/bob/diagramMemberships/alice:${shared.id}`;
    const memberRef = doc(first.db, memberPath);
    const viewerRef = doc(other.db, sharedPath);
    await assert.rejects(getDocFromServer(viewerRef), denied);
    await first.store.changeMember(shared.id, 'bob', 'viewer');
    const { sharingKey } = (await getDocFromServer(sharedRef)).data();
    const membership = {
      ownerId: 'alice',
      diagramId: shared.id,
      sharingKey,
      role: 'viewer',
    };
    await assert.rejects(setDoc(doc(other.db, memberPath), membership), denied);
    await assert.rejects(
      setDoc(memberRef, { ...membership, role: 'owner' }),
      denied,
    );
    await assert.rejects(
      setDoc(
        doc(first.db, `users/blocked/diagramMemberships/alice:${shared.id}`),
        membership,
      ),
      denied,
    );
    const sharedKey = `alice/${shared.id}`;
    assert.equal((await other.store.openDiagram(sharedKey)).role, 'viewer');
    assert.equal((await other.store.list())[0].id, sharedKey);
    assert.equal(
      (
        await getDocsFromServer(
          collection(other.db, 'users/bob/diagramMemberships'),
        )
      ).size,
      1,
    );
    await assert.rejects(
      getDocsFromServer(collection(other.db, 'users/alice/diagrams')),
      denied,
    );
    await assert.rejects(other.store.save(shared, 2, sharedKey), denied);
    await assert.rejects(deleteDoc(viewerRef), denied);
    await assert.rejects(deleteDoc(doc(other.db, memberPath)), denied);

    await first.store.changeMember(shared.id, 'bob', 'editor');
    await assert.rejects(
      setDoc(viewerRef, {
        ...encodeCloudDocument(shared, 3),
        sharingKey: randomUUID(),
      }),
      denied,
    );
    await assert.rejects(
      setDoc(viewerRef, {
        ...encodeCloudDocument(shared, 3),
        sharingKey,
        ownerId: 'bob',
      }),
      denied,
    );
    assert.equal(
      await other.store.save({ ...shared, name: 'Editor 수정' }, 2, sharedKey),
      3,
    );
    await assert.rejects(deleteDoc(viewerRef), denied);
    const revokedClient = device('fresh-revoked-client', 'bob');
    let notifyRevoked;
    const revocationWasSeen = new Promise((resolve) => {
      notifyRevoked = resolve;
    });
    const editorSeen = new Promise((resolve, reject) => {
      let editorVisible = false;
      const stop = other.store.watch(({ entries }) => {
        if (
          entries.some(({ id, role }) => id === sharedKey && role === 'editor')
        ) {
          editorVisible = true;
          resolve();
        } else if (editorVisible) notifyRevoked();
      }, reject);
      t.after(stop);
    });
    await editorSeen;
    await first.store.changeMember(shared.id, 'bob', null);
    // A fresh SDK instance proves server authorization without reusing the live
    // document listener's last server snapshot while the revocation propagates.
    await assert.rejects(
      getDocFromServer(doc(revokedClient.db, sharedPath)),
      denied,
    );
    await revocationWasSeen;
    assert.deepEqual(await other.store.list(), []);

    await setDoc(memberRef, membership);
    await deleteDoc(sharedRef);
    await setDoc(sharedRef, {
      ...encodeCloudDocument(shared, 1),
      sharingKey: randomUUID(),
    });
    await assert.rejects(
      getDocFromServer(doc(revokedClient.db, sharedPath)),
      denied,
    );
    await deleteDoc(memberRef);
    await deleteDoc(sharedRef);
  },
);
