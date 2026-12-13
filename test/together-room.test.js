'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { dispatch } = require('../cloudfunctions/pair/room-v4');
const { memoryDatabase } = require('./simulation');

function fixture() {
  const db = memoryDatabase();
  let now = Date.UTC(2026, 11, 12);
  const call = (uid, action = 'sync', args = {}) =>
    dispatch(db, uid, { version: 4, tableFlow: true, action, ...args }, now++);
  return { call, advance: (ms) => (now += ms) };
}

test('撤回后再申请，旧核对码和没有明确同意的回执都不能完成绑定', async () => {
  const { call } = fixture();
  const { pairing } = await call('a');
  const first = await call('b', 'join', { code: pairing.code, name: '阿月' });
  assert.equal((await call('b', 'join', { code: pairing.code })).pin, first.pin);
  assert.equal((await call('a')).applicant.pin, first.pin);
  await call('b', 'withdrawJoin', { pin: first.pin });
  const second = await call('b', 'join', { code: pairing.code, name: '阿月' });
  await assert.rejects(call('a', 'pairApprove', { pin: first.pin, accept: true }), /更新/);
  await assert.rejects(call('a', 'pairApprove', { pin: second.pin, accept: 'false' }), /确认/);
  assert.equal((await call('b')).access, 'waiting');
  const joined = await call('a', 'pairApprove', { pin: second.pin, accept: true });
  assert.equal((await call('b')).roomId, joined.roomId);
  assert.equal(joined.names[1], '阿月');
});

async function couple() {
  const f = fixture();
  const { pairing, roomId } = await f.call('a');
  const { pin } = await f.call('b', 'join', { code: pairing.code, name: '小满' });
  await f.call('a', 'pairApprove', { pin, accept: true });
  return { ...f, roomId, act: (who, action, data = {}) => f.call(who, action, { expectedRoom: roomId, ...data }) };
}

test('异地同时发来两种邀约只保留一张，婉拒后重发同一请求不会重新打扰对方', async () => {
  const { act } = await couple();
  const original = { kind: 'bridge', level: 1, commandId: 'card-112233' };
  const [a, b] = await Promise.all([
    act('a', 'duetInvite', original),
    act('b', 'duetInvite', { kind: 'sync', commandId: 'card-445566' }),
  ]);
  assert.equal(b.offer.id, a.offer.id);
  await assert.rejects(act('a', 'duetAccept', { offer: a.offer.id }), /另一半/);
  await act('b', 'decline', { offer: a.offer.id });
  const again = await act('a', 'duetInvite', original);
  assert.equal(again.offer, null);
  assert.equal(again.declinedOffer, a.offer.id);
  assert.equal((await act('b', 'sync')).offer, null);
  const fresh = await act('a', 'duetInvite', { ...original, commandId: 'card-112234' });
  assert.notEqual(fresh.offer.id, a.offer.id);
});

async function open(kind, level = 0) {
  const f = await couple();
  const { offer } = await f.act('a', 'duetInvite', { kind, level });
  const { duet } = await f.act('b', 'duetAccept', { offer: offer.id });
  let n = 0;
  const game = duet.id;
  const move = async (who, seq, i, extra = {}) =>
    f.act(who, 'duetMove', { game, seq, i, type: 'pick', op: 'client-' + ++n, ...extra });
  return { ...f, game, move, offer };
}
test('两人搭好桥后只有一方点了下一关，长期离开后不会让对方卡在旧邀约', async () => {
  const { act, move, game, advance } = await open('bridge');
  await move('a', 0, 41);
  const done = await move('b', 1, 31);
  assert.equal(done.duet.position.result.why, 'bridge');
  assert.equal((await act('b', 'duetHistory')).items[0].id, game);
  await act('a', 'duetAgain', { game, ready: true });
  advance(45000);
  const b = await act('b', 'sync');
  assert.deepEqual(b.duet.ready, [false, false]);
  const invite = await act('b', 'duetInvite', { kind: 'tide' });
  assert.equal(invite.offer.kind, 'tide');
  assert.deepEqual(
    (await act('b', 'duetRecord', { id: game })).record.frames.map((x) => x.at),
    [[41], [31]]
  );
});

test('不约而同的暗选只显示是否锁定，断线重发不会揭晓或多落，双方都亮棋后才能进入下一轮', async () => {
  const { act, move, game } = await open('sync');
  const first = await move('b', 0, 79, { op: 'secret-locked' });
  const again = await move('b', 0, 79, { op: 'secret-locked' });
  assert.deepEqual(again.duet, first.duet);
  const back = await act('a', 'sync');
  assert.equal(back.lastDuetOp, null);
  assert.equal(back.duet.position.board[79], 0);
  assert.equal(back.duet.position.secret, -1);
  assert.ok(!JSON.stringify(back.duet).includes('sealed'));
  assert.deepEqual(back.duet.locked, [false, true]);
  assert.equal(back.duet.seq, 0);
  await assert.rejects(move('b', 0, 32), /另一半/);
  await assert.rejects(act('b', 'duetUndo', { game, seq: 0 }), /不能/);
  const both = await move('a', 0, 79);
  assert.equal(both.duet.position.matches, 1);
  assert.equal(both.duet.position.board[79], 3);
  assert.equal(both.duet.position.stage, 'reveal');
  await move('b', 1, 0, { type: 'next' });
  await assert.rejects(move('a', 1, 0), /已更新/);
  await move('a', 1, 0, { type: 'next' });
  await Promise.all([move('a', 2, 18), move('b', 2, 19)]);
  const next = (await act('a', 'sync')).duet;
  assert.equal(next.position.board[18], 1);
  assert.equal(next.position.board[19], 2);
  assert.equal(next.position.n, 2);
  assert.equal(next.position.stage, 'reveal');
  await assert.rejects(move('b', 0, 79, { op: 'secret-locked' }), /已更新/);
  assert.deepEqual((await act('b', 'sync')).duet, next);
});

test('悔棋被婉拒后，迟到的同意只属于第一次请求，不能替第二次作答', async () => {
  const { act, move, game } = await open('tide');
  await move('a', 0, 40);
  const first = await act('a', 'duetUndo', { game, seq: 1 });
  const current = await act('b', 'duetUndo', { game, seq: first.duet.seq, answer: false });
  const next = await act('a', 'duetUndo', { game, seq: current.duet.seq });
  await assert.rejects(act('b', 'duetUndo', { game, seq: first.duet.seq, answer: true }), /不能|结束/);
  assert.equal((await act('a', 'sync')).duet.position.board[40], 1);
  const accepted = await act('b', 'duetUndo', { game, seq: next.duet.seq, answer: true });
  assert.equal(accepted.duet.position.board[40], 0);
  await assert.rejects(move('b', 1, 31), /已更新/);
});

test('从玩法发起配对时，明确确认才附带开局邀约，受邀人仍可选择晚点玩', async () => {
  const { call } = fixture();
  const { pairing } = await call('a');
  const { pin } = await call('b', 'join', { code: pairing.code });
  const intent = { kind: 'bridge', level: 3 };
  const room = await call('a', 'pairApprove', { pin, accept: true, intent, commandId: 'pair-and-play' });
  assert.equal(room.access, 'bound');
  assert.equal(room.offer?.kind, 'bridge');
  assert.equal(room.offer.level, 3);
  assert.equal(room.offer.by, 0);
  assert.equal(room.duet, null);
  const repeat = await call('a', 'pairApprove', { pin, accept: true, intent, commandId: 'pair-and-play' });
  assert.equal(repeat.offer.id, room.offer.id);
  await call('b', 'decline', { offer: room.offer.id, expectedRoom: room.roomId });
  const quiet = await call('a');
  assert.equal(quiet.access, 'bound');
  assert.equal(quiet.offer, null);
  assert.equal(quiet.duet, null);
});

test('棋盘来信可跨天，普通同步和未猜完的读取都不显示原话。重发只有一份，原棋谱不受影响', async () => {
  const { act, advance, call } = await couple();
  const first = {
    kind: 'draw',
    points: [2, 4, 6, 8, 10, 12, 14],
    message: '第一次牵手的夜晚',
    commandId: 'note-start',
  };
  const start = await act('b', 'letterStart', first);
  const { id } = start.mail;
  const get = (seat) => act(seat, 'letterOpen', { id });
  assert.equal(start.mail.stage, 'ask');
  assert.equal((await act('b', 'letterStart', first)).mail.id, id);
  assert.doesNotMatch(JSON.stringify(await act('a', 'sync')), /牵手/);
  assert.doesNotMatch(JSON.stringify(await get('a')), /牵手/);
  await assert.rejects(call('c', 'letterOpen', { id }), /棋室/);
  const normal = await act('a', 'duetInvite', { kind: 'join' });
  assert.equal(normal.mail.id, id);
  advance(2 * 86400000);
  const question = { id, seq: 1, question: '是下雨那天吗？', commandId: 'note-ask' };
  const a = await act('a', 'letterSend', question);
  assert.equal(a.mail.stage, 'answer');
  assert.equal((await act('a', 'letterSend', question)).mail.change, a.mail.change);
  await act('b', 'letterSend', { id, seq: 2, answer: true, commandId: 'note-answer' });
  await assert.rejects(act('b', 'letterClose', { id, change: 1, commandId: 'note-erase' }), /已更新/);
  await act('a', 'letterSend', { id, seq: 3, guess: '第一次的夜晚', commandId: 'note-guess' });
  assert.equal((await get('b')).letter.message, first.message);
  assert.equal((await act('a', 'letterList')).items[0].id, id);
  assert.equal((await act('a', 'history')).history.stats.total, 0);
  await act('b', 'letterStart', { ...first, commandId: 'next-1234' });
  assert.equal((await get('a')).letter.stage, 'done');
});

test('联机棋室被解除并重新配对，旧成员晚到的落子、悔棋、读信都不改变新棋室', async () => {
  const { game, act, call, roomId } = await open('tide');
  const { mail } = await act('b', 'letterStart', { kind: 'note', points: [11, 15], words: ['第一步', '另一种'] });
  await act('a', 'unbind');
  const fresh = await call('b');
  const { pin } = await call('c', 'join', { code: fresh.pairing.code });
  const room = await call('b', 'pairApprove', { pin, accept: true, expectedRoom: fresh.roomId });
  assert.notEqual(room.roomId, roomId);
  await assert.rejects(act('b', 'duetMove', { game, seq: 0, type: 'pick', op: 'stale-1', i: 30 }), /变更/);
  await assert.rejects(act('a', 'duetUndo', { game, seq: 1 }), /变更/);
  await assert.rejects(act('b', 'letterOpen', { id: mail.id }), /变更/);
  await assert.rejects(call('c', 'letterOpen', { expectedRoom: room.roomId, id: mail.id }), /收起/);
  const next = await call('b');
  assert.equal(next.mail, null);
  assert.equal(next.duet, null);
  assert.equal(next.access, 'bound');
});

test('同一有效配对卡附带不同玩法时，以本次申请的原玩法为准，核对窗口不能暗换关卡', async () => {
  const { call } = fixture();
  const { pairing } = await call('a');
  const intent = { kind: 'bridge', level: 4 };
  const first = await call('b', 'join', { code: pairing.code, intent });
  const { applicant } = await call('a');
  assert.deepEqual(applicant.intent, intent);
  assert.deepEqual((await call('b')).intent, intent);
  await assert.rejects(
    call('a', 'pairApprove', { pin: first.pin, accept: true, intent: { kind: 'sync', level: 0 } }),
    /玩法/
  );
  assert.equal((await call('b')).access, 'waiting');
  const next = await call('a', 'pairApprove', { pin: first.pin, accept: true, intent });
  assert.equal(next.offer.level, 4);
  assert.equal(next.offer.kind, 'bridge');
});

test('五种异地玩法从邀约到结算，再换先。双方看到同一最终棋盘、回放和普通战绩', async (t) => {
  for (const kind of ['bridge', 'tide', 'offer', 'sync', 'join'])
    await t.test(kind, async () => {
      const { act, game, move } = await open(kind);
      let { duet: g } = await act('a', 'sync');
      const finalPath = [37, 46, 38, 47, 39, 48, 40, 49, 41];
      for (let turns = 0; !g.ended && turns < 100; turns++) {
        const s = g.position;
        const actor = s.p === 0 ? 'a' : 'b';
        const available = s.board.map((n, i) => (n ? -1 : i)).filter((n) => n >= 0);
        if (kind === 'sync') {
          const reveal = s.stage === 'reveal';
          const cmd = { type: reveal ? 'next' : 'pick' };
          const point = 36 + s.n;
          const first = await move('b', g.seq, point, cmd);
          assert.deepEqual(first.duet.position.board, s.board);
          g = (await move('a', g.seq, point, cmd)).duet;
        } else {
          const point = kind === 'bridge' ? [41, 31][s.n] : kind === 'join' ? available[0] : finalPath[s.n];
          g = (await move(actor, g.seq, point, s.stage === 'offer' ? { j: available.at(-1) } : {})).duet;
        }
        const [a, b] = await Promise.all([act('a', 'sync'), act('b', 'sync')]);
        assert.deepEqual(a.duet, b.duet);
        assert.equal(a.duet.id, game);
        assert.equal(g.seq, turns + 1);
        if (kind === 'join' && !g.ended && g.position.stage === 'row')
          assert.equal(g.position.board.filter((x) => x === 2).length, g.position.n);
      }
      assert.ok(g.ended, '走到了结果');
      const result = g.position.result;
      if (kind === 'join') assert.ok(['full', 'five'].includes(result.why));
      if (kind === 'bridge') assert.equal(result.why, 'bridge');
      if (kind === 'sync') assert.equal(result.winner, 3);
      if (kind === 'tide' || kind === 'offer') assert.equal(result.winner, 1);
      for (const member of ['a', 'b']) {
        const { record } = await act(member, 'duetRecord', { id: game });
        assert.deepEqual(record.position, g.position);
        assert.equal(record.frames.at(-1).board, g.position.board.join(''));
        assert.equal(record.frames.length, g.position.n);
        assert.equal((await act(member, 'history')).history.stats.total, 0);
      }
      await act('a', 'duetAgain', { game, ready: true });
      const { duet: next } = await act('b', 'duetAgain', { game, ready: true });
      assert.notEqual(next.id, game);
      assert.equal(next.previous, game);
      assert.equal(next.black, 1);
      assert.equal(next.kind, kind);
      assert.equal(next.position.n, 0);
      assert.equal(next.level, kind === 'bridge' ? 1 : 0);
    });
});
