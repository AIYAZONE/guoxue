import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { proxySupabaseRequest } from '../lib/api-handlers.js';

const accountSource = readFileSync(new URL('../shared/account.js', import.meta.url), 'utf8');
const readerSource = readFileSync(new URL('../shared/deep-reading.js', import.meta.url), 'utf8');
const aiKey = 'guoxue_ai_chats_v1';
const snapKey = 'guoxue_sync_snap_v1';
const tombKey = 'guoxue_sync_tomb_v1';
const noteKey = 'guoxue_cards_v1';
const item = 'daxue:1:0';
const aiRecordKey = 'ai_chat::' + item;
const t0 = '2026-12-18T09:00:00.000Z';
const t1 = '2026-12-18T10:00:00.000Z';
const fixture = { messages: [{ role: 'user', content: 'Synthetic question' }], updatedAt: t0 };
const legacyMarker = { user_id: 'fixture-user', kind: 'ai_chat', item_key: item, payload: {}, updated_at: t1, deleted: true };

function storage() {
  const mem = new Map();
  return {
    getItem: key => mem.get(key) ?? null,
    setItem: (key, value) => mem.set(key, String(value)),
    removeItem: key => mem.delete(key),
    get: key => JSON.parse(mem.get(key) ?? 'null'),
    put: (key, value) => mem.set(key, JSON.stringify(value)),
  };
}

function loadClient(localStorage, db, source = accountSource) {
  const window = { localStorage, addEventListener() {} };
  const context = { window, localStorage, document: {
    readyState: 'loading', addEventListener() {}, dispatchEvent() {}, getElementById() { return null; },
  }, CustomEvent: class {}, setTimeout() {}, clearTimeout() {} };
  const injectable = source.replace('  window.GuoxueAccount = api;', `
    client = fakeClient;
    state.user = { id: 'fixture-user' };
    state.status = 'signed-in';
    window.GuoxueAccount = api;
  `);
  runInNewContext(injectable, { ...context, fakeClient: { from: () => db } });
  return window.GuoxueAccount;
}

function loadReader(localStorage, account) {
  const window = { localStorage, GuoxueAccount: account, addEventListener() {} };
  const context = { window, document: {
    readyState: 'loading', addEventListener() {}, querySelectorAll() { return []; },
  } };
  const injectable = readerSource.replace("  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);",
    "  window.readerTest = { deleteAiThreadByKey, getAiMessages, appendAiMessages };\n"
    + "  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);");
  runInNewContext(injectable, context);
  return window.readerTest;
}

test('old AI delete marker is dropped without dropping a note in the same batch', async (ctx) => {
  const oldOrigin = process.env.SUPABASE_ORIGIN;
  process.env.SUPABASE_ORIGIN = 'https://supabase.invalid';
  ctx.after(() => {
    if (oldOrigin === undefined) delete process.env.SUPABASE_ORIGIN;
    else process.env.SUPABASE_ORIGIN = oldOrigin;
  });
  const forwarded = [];
  ctx.mock.method(globalThis, 'fetch', async (_url, init) => {
    forwarded.push(JSON.parse(Buffer.from(init.body).toString()));
    return new Response(null, { status: 201 });
  });
  const note = { ...legacyMarker, kind: 'note', item_key: 'note-1', deleted: false, payload: { id: 'note-1' } };
  const explicit = { ...legacyMarker, payload: { deleteIntent: 'explicit-ai-delete-v1' } };
  const request = (rows, subpath = '/rest/v1/sync_records/?on_conflict=user_id,kind,item_key') =>
    proxySupabaseRequest({ method: 'POST', subpath, body: Buffer.from(JSON.stringify(rows)) });

  assert.equal((await request([note, legacyMarker, explicit])).status, 201);
  assert.deepEqual(forwarded, [[note, explicit]]);
  assert.equal((await request([legacyMarker])).status, 201);
  assert.equal(forwarded.length, 1);
  assert.equal((await request([legacyMarker], '/rest/v1/other_records')).status, 201);
  assert.deepEqual(forwarded[1], [legacyMarker]);
});

test('normal sync never infers AI deletion from polluted legacy snapshot or queue', async () => {
  const local = storage();
  local.put(snapKey, [aiRecordKey, 'note::ordinary']);
  local.put(tombKey, { [aiRecordKey]: t1 });
  local.put(noteKey, [{ id: 'ordinary', updatedAt: t0 }]);
  const upserts = [];
  const db = { select: () => ({ data: [] }), upsert: rows => { upserts.push(...rows); return {}; } };
  await loadClient(local, db).syncNow();
  assert.deepEqual(upserts.map(({ kind, deleted }) => ({ kind, deleted })), [{ kind: 'note', deleted: false }]);
  assert.deepEqual(local.get(snapKey), ['note::ordinary']);
  assert.deepEqual(local.get(tombKey), {});
});

test('an unmarked historical tombstone neither erases local history nor republishes it automatically', async () => {
  const local = storage();
  local.put(aiKey, { [item]: fixture });
  const db = { select: () => ({ data: [legacyMarker] }), upsert: () => assert.fail('must not republish old history') };
  const account = loadClient(local, db);
  await account.syncNow();
  assert.equal(account.state.status, 'signed-in');
  assert.deepEqual(local.get(aiKey)[item], fixture);
});

test('explicit deletion survives a failed upload and syncs to another device; a new dialogue can then start', async () => {
  const first = storage();
  const second = storage();
  first.put(aiKey, { [item]: fixture });
  second.put(aiKey, { [item]: fixture });
  let cloud = { ...legacyMarker, payload: fixture, updated_at: t0, deleted: false };
  let shouldFail = true;
  const db = {
    select: () => ({ data: [cloud] }),
    upsert: rows => {
      if (shouldFail) return { error: new Error('synthetic outage') };
      for (const row of rows) {
        assert.equal(row.kind, 'ai_chat');
        cloud = row;
      }
      return {};
    },
  };
  const firstAccount = loadClient(first, db);
  const reader = loadReader(first, firstAccount);
  assert.equal(reader.deleteAiThreadByKey(item), true);
  await firstAccount.syncNow();
  assert.equal(firstAccount.state.status, 'offline');
  assert.equal(cloud.deleted, false);
  assert.equal(first.get(aiKey)[item].deleteIntent, 'explicit-ai-delete-v1');

  shouldFail = false;
  await loadClient(first, db).syncNow(); // new tab/reload still has the pending operation
  assert.equal(cloud.deleted, true);
  assert.deepEqual(JSON.parse(JSON.stringify(cloud.payload)), { deleteIntent: 'explicit-ai-delete-v1' });
  const secondAccount = loadClient(second, db);
  await secondAccount.syncNow();
  assert.equal(loadReader(second, secondAccount).getAiMessages('daxue', 1, 0).length, 0);
  assert.equal(secondAccount.collectLocalStats().ai_chat, 0);

  reader.appendAiMessages({ bookKey: 'daxue', bookName: 'Test', chapterN: 1, paraIndex: 0 }, [
    { role: 'user', content: 'Different conversation' },
  ]);
  await firstAccount.syncNow();
  assert.equal(cloud.deleted, false);
  await secondAccount.syncNow();
  assert.equal(second.get(aiKey)[item].messages[0].content, 'Different conversation');
});

const legacyFile = process.env.GUOXUE_TEST_LEGACY_ACCOUNT;
test('released v11 client on the same storage cannot erase v12 history after proxy protection', { skip: !legacyFile }, async (ctx) => {
  const previous = process.env.SUPABASE_ORIGIN;
  process.env.SUPABASE_ORIGIN = 'https://supabase.invalid';
  ctx.after(() => {
    if (previous === undefined) delete process.env.SUPABASE_ORIGIN;
    else process.env.SUPABASE_ORIGIN = previous;
  });
  const rows = new Map();
  ctx.mock.method(globalThis, 'fetch', async (_url, init) => {
    for (const row of JSON.parse(Buffer.from(init.body).toString())) {
      rows.set(row.kind + '::' + row.item_key, row);
    }
    return new Response(null, { status: 201 });
  });
  const db = {
    select: () => ({ data: [...rows.values()] }),
    upsert: async batch => {
      const result = await proxySupabaseRequest({
        method: 'POST', subpath: '/rest/v1/sync_records?on_conflict=user_id,kind,item_key',
        body: Buffer.from(JSON.stringify(batch)),
      });
      return result.status === 201 ? {} : { error: new Error('mock upsert failed') };
    },
  };
  const local = storage();
  local.put(aiKey, { [item]: fixture });
  local.put(snapKey, [aiRecordKey]); // v12 already polluted the shared snapshot
  rows.set(aiRecordKey, { ...legacyMarker, payload: fixture, updated_at: t0, deleted: false });
  local.put(noteKey, [{ id: 'ordinary', updatedAt: t0 }]);
  await loadClient(local, db, readFileSync(legacyFile, 'utf8')).syncNow();
  assert.equal(rows.get(aiRecordKey).deleted, false);
  assert.equal(rows.get('note::ordinary').payload.id, 'ordinary');
  const fresh = storage();
  await loadClient(fresh, db).syncNow();
  assert.deepEqual(fresh.get(aiKey)[item], fixture);
});
