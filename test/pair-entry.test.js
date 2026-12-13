'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { compileFunction } = require('node:vm');
const { memoryDatabase } = require('./simulation');

// Load the same entry file that the WeChat deployment runs. Only the cloud SDK
// is replaced. Requests and responses cross JSON boundaries, as on a phone.
function runtime(db = memoryDatabase()) {
  const filename = require.resolve('../cloudfunctions/pair/index.js');
  const load = createRequire(filename);
  let openId;
  const cloud = {
    DYNAMIC_CURRENT_ENV: 'test',
    init: ({ env }) => assert.equal(env, 'test'),
    database: () => db,
    getWXContext: () => ({ OPENID: openId }),
  };
  const exported = {};
  const run = compileFunction(readFileSync(filename, 'utf8'), ['exports', 'require', 'process'], { filename });
  run(exported, (id) => (id === 'wx-server-sdk' ? cloud : load(id)), { env: {} });
  return async (seat, action = 'sync', fields = {}) => {
    openId = seat;
    const result = await exported.main(
      JSON.parse(JSON.stringify({ version: 4, tableFlow: true, action, ...fields }))
    );
    return JSON.parse(JSON.stringify(result));
  };
}
test('pair 实际入口 · 事务异常或回执为空时不向已发布的小游戏返回技术错误或空对象', async () => {
  const raw = "Cannot read properties of undefined (reading 'result')";
  for (const runTransaction of [
    async () => {
      throw new TypeError(raw);
    },
    async () => undefined,
    async () => {
      throw null;
    },
  ]) {
    const call = runtime({ runTransaction });
    const reply = await call('member1', 'duetInvite', { kind: 'sync' });
    assert.match(reply.error, /棋室|核对/);
    assert.doesNotMatch(reply.error, /undefined|result|Cannot/);
  }
});

test('pair 实际入口 · 已发布客户端的五种异地邀约均可入座、核对落子回执、离开并再约', async (t) => {
  const call = runtime();
  const initial = await call('first');
  assert.equal(initial.access, 'owner');
  const pending = await call('second', 'join', { code: initial.pairing.code });
  const bound = await call('first', 'pairApprove', { accept: true, pin: pending.pin });
  assert.equal(bound.access, 'bound');
  assert.equal(bound.roomId, (await call('second')).roomId);
  const act = (who, action, fields = {}) => call(who, action, { expectedRoom: bound.roomId, ...fields });
  for (const [kind, point] of [
    ['bridge', 41],
    ['join', 40],
    ['sync', 40],
    ['offer', 40],
    ['tide', 40],
  ]) {
    await t.test(kind, async () => {
      const invite = { kind, level: 0, commandId: 'send-' + kind };
      const a = await act('first', 'duetInvite', invite);
      assert.equal(a.playVersion, 1);
      assert.equal(a.letterVersion, 1);
      assert.equal(a.offer?.kind, kind);
      const b = await act('second', 'sync');
      assert.equal(a.offer.id, b.offer.id);
      const again = await act('first', 'duetInvite', invite);
      assert.equal(again.offer.id, a.offer.id);
      const joined = await act('second', 'duetAccept', { offer: b.offer.id, commandId: 'accept-' + kind });
      assert.equal(joined.duet?.offerId, a.offer.id);
      const original = await act('first', 'sync');
      assert.equal(original.duet.id, joined.duet.id);
      assert.equal(original.offer, null);
      const cmd = { game: original.duet.id, type: 'pick', seq: original.duet.seq, i: point, op: 'place-' + kind };
      if (kind === 'offer') cmd.j = 41;
      const put = await act('first', 'duetMove', cmd);
      assert.equal(put.lastDuetOp, cmd.op, put.error);
      const received = await act('second', 'sync');
      assert.equal(received.duet.seq, put.duet.seq);
      assert.equal(received.lastDuetOp, null);
      if (kind === 'sync') {
        assert.equal(received.duet.position.secret, -1);
        assert.deepEqual(received.duet.locked, [true, false]);
      }
      assert.equal(
        (await act('first', 'duetLeave', { game: cmd.game, seq: put.duet.seq, commandId: 'leave-' + kind })).duet,
        null
      );
    });
  }
  const bad = await act('first', 'duetAccept', { offer: 'expired' });
  assert.match(bad.error, /邀约已结束/);
  assert.equal(bad.code, undefined);
});

test('云端已提交但事务应答中断时，已发布客户端只收到已核实的申请、邀约与这一手，不重复写入', async () => {
  const db = memoryDatabase();
  let lost = false,
    writes = 0;
  const call = runtime({
    async runTransaction(fn) {
      const result = await db.runTransaction((tx) =>
        fn({
          collection(name) {
            return {
              doc(id) {
                const ref = tx.collection(name).doc(id);
                return {
                  get: () => ref.get(),
                  set: (value) => {
                    writes++;
                    return ref.set(value);
                  },
                };
              },
            };
          },
        })
      );
      if (lost) {
        lost = false;
        throw new TypeError("Cannot read properties of undefined (reading 'result')");
      }
      return result;
    },
  });
  const owner = await call('first'),
    guest = await call('second');
  const roomId = owner.roomId;
  const lose = (seat, action, fields) => {
    lost = true;
    return call(seat, action, { expectedRoom: roomId, ...fields });
  };
  const waiting = await lose('second', 'join', {
    code: owner.pairing.code,
    expectedRoom: guest.roomId,
    commandId: 'join-test1',
  });
  assert.equal(waiting.access, 'waiting');
  const pair = await lose('first', 'pairApprove', { pin: waiting.pin, accept: true, commandId: 'approve-test1' });
  assert.equal(pair.access, 'bound');
  assert.equal(pair.lastCommand, 'approve-test1');
  writes = 0;
  const sent = await lose('first', 'duetInvite', { kind: 'sync', level: 0, commandId: 'invite-test1' });
  assert.equal(sent.offer.kind, 'sync');
  assert.equal(writes, 1);
  const accept = await lose('second', 'duetAccept', { offer: sent.offer.id, commandId: 'accept-test1' });
  assert.equal(accept.duet.offerId, sent.offer.id);
  const game = accept.duet.id;
  writes = 0;
  const first = await lose('first', 'duetMove', { game, type: 'pick', seq: 0, i: 40, op: 'pick-01' });
  assert.equal(first.lastDuetOp, 'pick-01');
  assert.equal(first.duet.position.secret, -1);
  assert.deepEqual(first.duet.locked, [true, false]);
  assert.equal(writes, 1);
  const second = await lose('second', 'duetMove', { game, type: 'pick', seq: 0, i: 40, op: 'pick-02' });
  assert.equal(second.duet.position.stage, 'reveal');
  assert.equal(second.duet.seq, 1);
  const stopped = runtime({
    runTransaction() {
      throw Error('network error');
    },
  });
  const missed = await stopped('first', 'duetInvite', {
    expectedRoom: roomId,
    kind: 'tide',
    commandId: 'missed-first',
  });
  assert.equal(missed.code, 'ROOM_UNCONFIRMED');
  assert.equal(missed.offer, undefined);
});

test('只读核对绑定到本人、本棋室、本局和本次操作，其他人或旧回执不能冒领', async () => {
  const db = memoryDatabase();
  let fail = false;
  const call = runtime({
    runTransaction(fn) {
      if (fail) {
        fail = false;
        return Promise.resolve(undefined);
      }
      return db.runTransaction(fn);
    },
  });
  const owner = await call('one');
  const wait = await call('two', 'join', { code: owner.pairing.code });
  const room = await call('one', 'pairApprove', { pin: wait.pin, accept: true });
  const expectedRoom = room.roomId;
  const sent = await call('one', 'duetInvite', { expectedRoom, kind: 'sync', commandId: 'invite-123' });
  const joined = await call('two', 'duetAccept', { expectedRoom, offer: sent.offer.id, commandId: 'accept-123' });
  const game = joined.duet.id;
  const fields = { expectedRoom, game, type: 'pick', seq: 0, i: 40, op: 'pick-123' };
  const pick = await call('one', 'duetMove', fields);
  assert.equal(pick.lastDuetOp, fields.op);
  for (const [seat, action, payload] of [
    ['two', 'duetMove', fields],
    ['one', 'duetMove', { ...fields, game: 'earlier' }],
    ['one', 'duetMove', { ...fields, op: 'pick-999' }],
    ['one', 'duetMove', { ...fields, expectedRoom: 'different' }],
    ['one', 'duetMove', { ...fields, expectedRoom: undefined }],
    ['two', 'duetInvite', { expectedRoom, commandId: 'invite-123' }],
    ['three', 'duetInvite', { expectedRoom, commandId: 'invite-123' }],
    ['one', 'duetInvite', { expectedRoom, commandId: 'invite-other' }],
  ]) {
    fail = true;
    const reply = await call(seat, action, payload);
    assert.equal(reply.code, 'ROOM_UNCONFIRMED');
    assert.equal(reply.duet, undefined);
    assert.equal(reply.lastCommand, undefined);
  }
  fail = true;
  const verified = await call('one', 'duetMove', fields);
  assert.equal(verified.lastDuetOp, fields.op);
  assert.equal(verified.duet.position.secret, -1);
  assert.equal(verified.duet.sealed, undefined);
});
