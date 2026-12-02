import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TextDecoder } from 'node:util';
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
  updateDoc,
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
    function device(
      name,
      uid,
      { verified = true, provider = 'google.com' } = {},
    ) {
      const app = initializeApp({ projectId }, name);
      const db = getFirestore(app);
      connectFirestoreEmulator(
        db,
        '127.0.0.1',
        Number(port),
        uid
          ? {
              mockUserToken: {
                sub: uid,
                email: uid + '@example.test',
                email_verified: verified,
                firebase: { sign_in_provider: provider, identities: {} },
              },
            }
          : undefined,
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
    await setApproval('eve', true);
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

    const preview = { ...diagram, id: randomUUID(), name: '미리보기 흐름' };
    const thumbnail =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l2sAAAAASUVORK5CYII=';
    const previewPath = `users/alice/diagrams/${preview.id}`;
    const previewRef = doc(first.db, previewPath);
    const previewDocument = encodeCloudDocument(preview, 1, thumbnail);
    const { decodeDiagram } = await vite.ssrLoadModule(
      '/src/lib/storage/format.ts',
    );
    const payload = JSON.parse(
      new TextDecoder().decode(previewDocument.payload.toUint8Array()),
    );
    assert.equal(decodeDiagram(payload).id, preview.id);
    const nearLimitId = randomUUID();
    const withMemo = (memo) => ({
      ...preview,
      id: nearLimitId,
      edges: preview.edges.map((edge, index) =>
        index === 0 ? { ...edge, memo } : edge,
      ),
    });
    assert(preview.edges.length > 0);
    const emptyMemo = encodeCloudDocument(withMemo(''), 1);
    const nearLimit = withMemo(
      'x'.repeat(cloudPayloadLimit - emptyMemo.payload.toUint8Array().length),
    );
    const bodyOnly = encodeCloudDocument(nearLimit, 1);
    assert.equal(bodyOnly.payload.toUint8Array().length, cloudPayloadLimit);
    assert.equal(payload.thumbnail, thumbnail);
    const oversized = encodeCloudDocument(nearLimit, 1, thumbnail);
    assert.deepEqual(
      oversized.payload.toUint8Array(),
      bodyOnly.payload.toUint8Array(),
    );
    await setDoc(
      doc(first.db, `users/alice/diagrams/${nearLimitId}`),
      oversized,
    );
    assert.equal((await second.store.list())[0].thumbnail, undefined);
    assert.deepEqual(
      (await second.store.openDiagram(nearLimitId)).diagram,
      nearLimit,
    );
    await second.store.removeDiagram(nearLimitId, 1);

    await setDoc(previewRef, previewDocument);
    assert.equal((await second.store.list())[0].thumbnail, thumbnail);
    assert.deepEqual(
      (await second.store.openDiagram(preview.id)).diagram,
      preview,
    );
    assert.deepEqual(await other.store.list(), []);
    await assert.rejects(getDocFromServer(doc(other.db, previewPath)), denied);
    await assert.rejects(first.store.save(preview, 0), { revision: 1 });
    assert.equal((await second.store.list())[0].thumbnail, thumbnail);

    // The SSR client cannot render a preview. Its normal save still commits
    // the newer body and must not carry over the previous revision's image.
    const editedPreview = { ...preview, name: '미리보기 없이 저장한 흐름' };
    assert.equal(await first.store.save(editedPreview, 1), 2);
    assert.equal((await second.store.list())[0].thumbnail, undefined);
    assert.deepEqual(
      (await second.store.openDiagram(preview.id)).diagram,
      editedPreview,
    );
    await first.store.removeDiagram(preview.id, 2);

    const shared = { ...diagram, id: randomUUID() };
    const sharedPath = `users/alice/diagrams/${shared.id}`;
    const sharedRef = doc(first.db, sharedPath);
    await first.store.insert(shared);
    const memberPath = `users/bob/diagramMemberships/alice:${shared.id}`;
    const memberRef = doc(first.db, memberPath);
    const viewerRef = doc(other.db, sharedPath);
    const bob = 'bob@example.test';
    await first.store.invites.create(shared.id, 'Bob@EXAMPLE.TEST', 'viewer');
    await assert.rejects(
      first.store.invites.create(shared.id, bob, 'editor'),
      /이미 초대/,
    );
    const [invite] = await first.store.invites.list(shared.id);
    const link = {
      ownerId: 'alice',
      diagramId: shared.id,
      token: invite.token,
    };
    const { sharingKey, revision } = (await getDocFromServer(sharedRef)).data();
    assert.equal(revision, 1);
    const membership = {
      ownerId: 'alice',
      diagramId: shared.id,
      sharingKey,
      role: 'viewer',
      inviteEmail: bob,
      inviteToken: invite.token,
    };
    await assert.rejects(getDocFromServer(viewerRef), denied);
    await assert.rejects(setDoc(memberRef, membership), denied);
    await assert.rejects(setDoc(doc(other.db, memberPath), membership), denied);
    await assert.rejects(
      getDocsFromServer(collection(other.db, sharedPath + '/invitations')),
      denied,
    );
    const wrongEmail = device('wrong-email', 'eve');
    const unverified = device('unverified-email', 'bob', { verified: false });
    const otherProvider = device('non-google', 'bob', { provider: 'password' });
    const third = device('unapproved-invite', 'blocked');
    for (const client of [wrongEmail, unverified, otherProvider, third]) {
      await assert.rejects(client.store.invites.accept(link, bob), denied);
    }
    await assert.rejects(
      wrongEmail.store.invites.accept(link, 'eve@example.test'),
      /사용할 수 없는 초대/,
    );
    await assert.rejects(
      other.store.invites.accept({ ...link, token: randomUUID() }, bob),
      /사용할 수 없는 초대/,
    );
    const sharedKey = `alice/${shared.id}`;
    assert.equal(await other.store.invites.accept(link, bob), sharedKey);
    assert.equal(await other.store.invites.accept(link, bob), sharedKey);
    assert.equal(
      (await first.store.invites.list(shared.id))[0].memberId,
      'bob',
    );
    assert.equal((await other.store.openDiagram(sharedKey)).role, 'viewer');
    assert.equal((await other.store.list())[0].id, sharedKey);
    await assert.rejects(
      getDocsFromServer(collection(other.db, 'users/alice/diagrams')),
      denied,
    );
    await assert.rejects(other.store.save(shared, 1, sharedKey), denied);
    await assert.rejects(deleteDoc(viewerRef), denied);
    await assert.rejects(deleteDoc(doc(other.db, memberPath)), denied);
    await assert.rejects(
      setDoc(doc(other.db, memberPath), { ...membership, role: 'editor' }),
      denied,
    );

    await first.store.invites.change(shared.id, invite, 'editor');
    await assert.rejects(
      setDoc(viewerRef, {
        ...encodeCloudDocument(shared, 2),
        sharingKey: randomUUID(),
      }),
      denied,
    );
    await assert.rejects(
      setDoc(viewerRef, {
        ...encodeCloudDocument(shared, 2),
        sharingKey,
        ownerId: 'bob',
      }),
      denied,
    );
    assert.equal(
      await other.store.save({ ...shared, name: 'Editor 수정' }, 1, sharedKey),
      2,
    );
    await assert.rejects(deleteDoc(viewerRef), denied);
    await assert.rejects(
      deleteDoc(doc(first.db, sharedPath + '/invitations/' + bob)),
      denied,
    );
    const revoked = device('fresh-revoked-client', 'bob');
    let notifyRevoked;
    const removalSeen = new Promise((resolve) => {
      notifyRevoked = resolve;
    });
    const editorSeen = new Promise((resolve, reject) => {
      let visible = false;
      const stop = other.store.watch(({ entries }) => {
        if (
          entries.some(({ id, role }) => id === sharedKey && role === 'editor')
        ) {
          visible = true;
          resolve();
        } else if (visible) notifyRevoked();
      }, reject);
      t.after(stop);
    });
    await editorSeen;
    await first.store.invites.change(shared.id, invite, 'viewer');
    const downgraded = await other.store.openDiagram(sharedKey);
    assert.equal(downgraded.role, 'viewer');
    assert.equal(downgraded.diagram.name, 'Editor 수정');
    await assert.rejects(
      other.store.save({ ...shared, name: '회수 후 수정' }, 2, sharedKey),
      denied,
    );
    assert.equal((await first.store.openDiagram(shared.id)).revision, 2);
    await first.store.invites.change(shared.id, invite, null);
    await assert.rejects(getDocFromServer(doc(revoked.db, sharedPath)), denied);
    await assert.rejects(revoked.store.save(shared, 2, sharedKey), denied);
    await assert.rejects(
      revoked.store.invites.accept(link, bob),
      /사용할 수 없는 초대/,
    );
    assert.deepEqual(await revoked.store.list(), []);
    await removalSeen;

    await first.store.invites.create(shared.id, bob, 'viewer');
    const [newInvite] = await first.store.invites.list(shared.id);
    await assert.rejects(
      revoked.store.invites.accept(link, bob),
      /사용할 수 없는 초대/,
    );
    await revoked.store.invites.accept(
      { ...link, token: newInvite.token },
      bob,
    );
    await first.store.invites.create(shared.id, 'eve@example.test', 'viewer');
    await assert.rejects(deleteDoc(sharedRef), denied);
    await updateDoc(sharedRef, { sharingClosed: true });
    await assert.rejects(
      first.store.invites.create(shared.id, 'other@example.test', 'viewer'),
      denied,
    );
    await first.store.removeDiagram(shared.id, 2);
    assert.deepEqual(await first.store.invites.list(shared.id), []);
    assert.equal((await getDocFromServer(memberRef)).exists(), false);
    await setDoc(sharedRef, {
      ...encodeCloudDocument(shared, 1),
      sharingKey: randomUUID(),
    });
    const fresh = device('recreated-diagram-client', 'bob');
    await assert.rejects(getDocFromServer(doc(fresh.db, sharedPath)), denied);
    await first.store.removeDiagram(shared.id, 1);
  },
);
