'use strict';

const crypto = require('crypto');
const rules = require('./together-rules');
const { requireRule: check } = require('./room-rules');

const randomKey = (prefix) => prefix + '-' + crypto.randomBytes(12).toString('hex');
const other = (seat) => 1 - seat;

function createGame(kind, level, black, now) {
  const g = rules.create(
    randomKey('duet'),
    kind,
    level,
    black,
    'remote',
    crypto.randomBytes(4).readUInt32BE(0),
    now
  );
  g.receipts = [null, null];
  return g;
}

// The only representation allowed on the wire. Do not spread a stored game here.
// In particular, the two sealed coordinates never leave the transaction early.
function visible(game) {
  if (!game) return null;
  const {
    id,
    kind,
    level,
    scope,
    black,
    position,
    seq,
    locked,
    ready,
    started,
    ended,
    offerId,
    previous,
    undoBy,
  } = game;
  return {
    id,
    kind,
    level,
    scope,
    black,
    position: { ...position, secret: -1 },
    seq,
    locked,
    ready,
    started,
    ended,
    offerId: offerId || null,
    previous: previous || null,
    canUndo: !!game.before && !ended,
    undoBy: undoBy == null ? null : undoBy,
  };
}

function applyTurn(game, seat, cmd, now) {
  const state = game.position;
  check(!state.result && cmd.seq === game.seq, '棋局已更新，请看看最新的一手');
  check(rules.canChoose(game, seat), '已经交给另一半了，等 TA 一起完成');
  if (game.kind === 'sync') {
    // Both participants submit at the same round number, in either order.
    const reveal = state.stage === 'reveal';
    check(cmd.type === (reveal ? 'next' : 'pick'), '这一轮已更新');
    if (!reveal) {
      check(rules.allowed(state, cmd.i), '请选择空交叉点');
      if (!game.sealed) game.sealed = [null, null];
      game.sealed[seat] = cmd.i;
    }
    game.locked[seat] = true;
    if (!game.locked[other(seat)]) return game;
    game.locked = [false, false];
    if (reveal) return rules.advance(game, { type: 'next' }, now);
    const first = rules.actor(game);
    const picks = game.sealed;
    delete game.sealed;
    const hidden = rules.advance(game, { type: 'pick', i: picks[first] }, now);
    const passed = rules.advance(hidden, { type: 'pass' }, now);
    const next = rules.advance(passed, { type: 'pick', i: picks[other(first)] }, now);
    next.seq = game.seq + 1;
    return next;
  }
  check(cmd.type === 'pick', '请按当前玩法落子');
  const updated = rules.advance(game, { type: 'pick', i: cmd.i, j: cmd.j, cue: cmd.cue }, now);
  // At most one previous decision is kept. A request must be accepted by the
  // other seat before changing the board. A new move cancels the request.
  updated.before = { position: game.position, length: game.frames.length };
  updated.undoBy = null;
  return updated;
}

// Called inside the same room transaction as ordinary invitations and pairing.
async function handle(room, seat, event, now, store) {
  const { action } = event;
  let game = room.duet;
  if (action === 'duetInvite') {
    check(rules.info(event.kind), '请选择玩法');
    const level = event.kind === 'bridge' ? event.level : 0;
    check(rules.validLevel(level), '关卡已更新');
    check(!room.game && !(game && !game.ended), '先回到正在下的那盘吧');
    if (room.offer && room.offer.expires > now) return;
    check(!game || !game.ready.some(Boolean), '另一半正等你再来一局');
    check(!room.nextRound || !room.nextRound.ready.some(Boolean), '先结束上次的约棋');
    room.duet = null;
    room.nextRound = null;
    room.seriesWait = null;
    room.declinedOffer = null;
    room.offer = {
      id: randomKey('offer'),
      kind: event.kind,
      level,
      by: seat,
      expires: now + 30 * 60 * 1000,
      tableFlow: true,
      requireAcceptance: true,
      mode: 'slow',
    };
    return;
  }
  if (action === 'duetAccept') {
    if (game && game.offerId === event.offer) return;
    const offer = room.offer;
    check(!!offer && offer.kind && offer.id === event.offer && offer.expires > now, '这次邀约已结束');
    check(offer.by !== seat && !room.game && (!game || game.ended), '请等另一半接受邀约');
    game = createGame(offer.kind, offer.level, offer.by, now);
    game.offerId = offer.id;
    room.offer = null;
    room.duet = game;
    return;
  }
  if (action === 'duetLeave' && !game) return;
  if (action === 'duetAgain' && game && game.previous === event.game) return;
  check(game && game.id === event.game, '这局已结束，请回棋室看看');
  if (action === 'duetLeave') {
    check(event.seq === game.seq, '另一半刚有新动作，请重新确认');
    room.duet = null;
    return;
  }
  if (action === 'duetAgain') {
    check(game.ended && typeof event.ready === 'boolean' && !room.game && !room.offer, '请等这局结束');
    game.ready[seat] = event.ready;
    if (game.ready.every(Boolean)) {
      const level =
        game.kind === 'bridge' && game.position.result.why === 'bridge'
          ? (game.level + 1) % rules.bridges.length
          : game.level;
      const next = createGame(game.kind, level, 1 - game.black, now);
      next.previous = game.id;
      room.duet = next;
    }
    return;
  }
  if (action === 'duetUndo') {
    check(game.kind !== 'sync' && !game.ended && game.before && event.seq === game.seq, '暂时不能退回这一步');
    if (event.answer === undefined) {
      check(game.undoBy == null || game.undoBy === seat, '请先回应另一半的请求');
      game.undoBy = seat;
    } else {
      check(typeof event.answer === 'boolean' && game.undoBy === other(seat), '悔棋请求已结束');
      if (event.answer) {
        game.position = game.before.position;
        game.frames = game.frames.slice(0, game.before.length);
        delete game.before;
      }
      // A delayed answer cannot decide a later request on the same board.
      game.seq++;
      game.undoBy = null;
    }
    return;
  }
  check(action === 'duetMove', '当前玩法需要更新');
  check(typeof event.op === 'string' && /^[a-z0-9-]{6,64}$/.test(event.op), '缺少落子标记');
  if (game.receipts[seat] === event.op) return;
  game = applyTurn(game, seat, event, now);
  game.receipts[seat] = event.op;
  room.duet = game;
  if (game.ended) {
    if (game.kind === 'bridge' && game.position.result.why === 'bridge') {
      room.bridges = [...new Set([...(room.bridges || []), game.level])];
    }
    room.duetHistory = [rules.summary(game), ...(room.duetHistory || [])].slice(0, 60);
    await store({ ...visible(game), frames: game.frames });
    game.frames = [];
    delete game.before;
  }
}

module.exports = { handle, visible };
