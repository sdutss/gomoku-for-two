'use strict';
const {valid} = require('./rules');
const Play = require('./together-rules');
const Letters = require('./letter-rules');

function readable(value) {
  // Old servers and WeChat may pass a stack trace as the message. Only brief
  // player-facing messages should make their way onto the board.
  return (
    typeof value === 'string' &&
    value.length <= 80 &&
    /[\u4e00-\u9fff]/.test(value) &&
    !/[\r\n{}]|[a-zA-Z_]{4,}|:\/\/|[0-9]{7,}/.test(value)
  );
}

function message(error, fallback = '棋室暂时没回应，请刷新后重试') {
  const raw = error && (error.message || error.errMsg);
  return readable(raw) ? raw : fallback;
}

function unavailable(data, text) {
  if (!/暂不可用|暂时不可用|不支持此操作/.test(text)) return null;
  const key = /^duet/.test(data.action) ? 'playVersion' : /^letter/.test(data.action) ? 'letterVersion' : null;
  const label = key === 'playVersion' ? '异地玩法' : key === 'letterVersion' ? '异地信箱' : '棋室';
  return Object.assign(new Error(label + '待更新，请重新检查'), { feature: key });
}

const twoSeats = (value) => Array.isArray(value) && value.length === 2;
const mailSummary = (m) => m && m.id && Letters.info(m.kind) && twoSeats(m.locked);
function board(g) {
  const s = g && g.position;
  return !!(
    g &&
    g.id &&
    Play.info(g.kind) &&
    s &&
    Array.isArray(s.board) &&
    s.board.length === Play.N * Play.N &&
    twoSeats(g.ready) &&
    twoSeats(g.locked) &&
    (!g.ended || s.result)
  );
}

// A partial reply must never replace a playable room, an unsent selection or
// the list on screen. Archive reads and full snapshots use different shapes.
function complete(data, result) {
  const { action } = data;
  if (action === 'letterList') return Array.isArray(result.items) && result.items.every(mailSummary);
  if (action === 'letterOpen') {
    const m = result.letter;
    return (
      mailSummary(m) && m.id === data.id && Array.isArray(m.moves) && (m.kind !== 'note' || Array.isArray(m.pages))
    );
  }
  if (action === 'duetHistory')
    return (
      Array.isArray(result.items) &&
      result.items.every((row) => row && row.id && Play.info(row.kind) && Number.isFinite(row.ended) && row.result)
    );
  if (action === 'duetRecord')
    return (
      board(result.record) &&
      result.record.id === data.id &&
      result.record.ended &&
      Array.isArray(result.record.frames)
    );
  if (action === 'history') return result.history && Array.isArray(result.history.items) && result.history.stats;
  if (action === 'record')
    return result.record && result.record.id === data.id && Array.isArray(result.record.moves);
  if ((action === 'favorite' || action === 'pick') &&
      (!result.record || result.record.id !== data.id || !Array.isArray(result.record.moves) ||
       !twoSeats(result.record.picks))) return false;
  if (action === 'away') return result.ok;
  if (result.access === 'locked') return action === 'sync';
  if (!['owner', 'bound', 'waiting'].includes(result.access)) return false;
  if (!result.roomId || ![0, 1].includes(result.seat)) return false;
  if (result.game) {
    const g = result.game;
    if (!g.id || ![0,1].includes(g.turn) || ![0,1].includes(g.black) || g.ended ||
        !Array.isArray(g.moves) || g.moves.length > 225 || (g.arrivals && !twoSeats(g.arrivals))) return false;
    const occupied = new Set();
    for (const move of g.moves) {
      if (!move || !valid(move.i) || ![1,2].includes(move.color) || occupied.has(move.i)) return false;
      occupied.add(move.i);
    }
  }
  if (result.nextRound && (!result.nextRound.after || !twoSeats(result.nextRound.ready))) return false;
  if (result.offer && (!result.offer.id || ![0,1].includes(result.offer.by))) return false;
  if (result.applicant && typeof result.applicant.pin !== 'string') return false;
  if (result.revision != null && !Number.isSafeInteger(result.revision)) return false;
  if (result.mail && !mailSummary(result.mail)) return false;
  if (result.duet && !board(result.duet)) return false;
  return true;
}

// Sync and writes run independently. A missing response does not tell us whether
// the transaction committed. Only retry a sync, never replay a write here.
async function send(platform, data, verify, mayRetry) {
  let response;
  try {
    response = await platform.cloud.callFunction({ name: 'pair', data });
  } catch (_) {
    // The SDK can reject even after a successful commit.
  }
  const result = response && response.result;
  if (
    result &&
    typeof result === 'object' &&
    !Array.isArray(result) &&
    Object.keys(result).length &&
    result.code !== 'ROOM_UNCONFIRMED'
  ) {
    if (!result.error && complete(data, result)) return response;
    if (readable(result.error)) throw unavailable(data, result.error) || new Error(result.error);
  }
  if (mayRetry && mayRetry()) return send(platform, data);
  if (verify) {
    const checked = await verify();
    if (checked && checked.record) return { result: checked };
    if (checked) throw Error('暂未核对到这次操作，请刷新后重试');
  }
  throw Error('网络不稳，暂未收到棋室确认');
}
// Some v4 responses (card preview, expired offers, waiting for a PIN)
// can change without advancing the room revision.
function picture(app) {
  const { now, seen, lastCommand, lastDuetOp, revision, ...state } = app.room;
  const expires = [state.pairing, state.pairPreview, state, state.offer]
    .map(item => item && item.expires && app.expiryText(item.expires));
  return JSON.stringify([state, expires, app.isPartnerHere(), app.cloudError]);
}

// Revisions are comparable only within the same room. Retain support for
// older servers until a versioned snapshot has been accepted.
function accepts(previous, next, number, accepted) {
  if (next.roomId === previous.roomId && previous.revision != null) {
    if (next.revision == null) throw Error('棋室信息不完整，请重新连接');
    if (next.revision !== previous.revision) return next.revision > previous.revision;
  }
  return number >= accepted;
}

function acknowledge(app, result) {
  if (app.commandAck && result.roomId === app.commandAck.room
    && result.lastCommand === app.commandAck.id) app.commandAck.resolve({ result });
  const stone = app.pendingMove;
  if (stone && stone.acknowledge) {
    const confirmed = result.game && result.game.id === stone.id && result.game.moves[stone.ply];
    if (confirmed || !result.game || result.game.id !== stone.id) {
      stone.acknowledge({ result: { moved: !!confirmed && confirmed.i === stone.i && confirmed.color === stone.color } });
    }
  }
  if (app.duetAck && result.duet && app.duetAck.game === result.duet.id
    && app.duetAck.op === result.lastDuetOp) app.duetAck.resolve({ result: { confirmed: true } });
}

async function exchange(app, data, sync, sent) {
  const { action } = data;
  // A successful board sync is also an acknowledgement. Do not make the next turn
  // wait for the original request to finish on a slow mobile connection.
  const pending = action === 'move' && app.pendingMove;
  const requests = [];
  if (sync) requests.push(new Promise(resolve => { sync.cancel = () => resolve(null); }));
  if (data.commandId) {
    requests.push(new Promise(resolve => {
      app.commandAck = { id: data.commandId, room: app.room.roomId, resolve };
    }));
  }
  if (action === 'duetMove') {
    requests.push(new Promise(resolve => {
      app.duetAck = { game: data.game, op: data.op, resolve };
    }));
  }
  let timer, check, response;
  if (pending) requests.push(new Promise(resolve => { pending.acknowledge = resolve; }));
  requests.push(new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error('网络慢了些，正在核对棋室')), 6500);
  }));
  let active = true;
  const canVerify = () => active && app.visible && data.expectedRoom === app.room.roomId;
  const mark = action === 'favorite' || action === 'pick';
  const verify = mark ? async () => {
    if (!canVerify()) return;
    const result = await app.request('record', { id: data.id });
    if (canVerify()) return { record: result.record };
  } : pending || data.commandId || action === 'duetMove' ? async () => {
    if (!canVerify()) return;
    clearTimeout(check);
    // A read that started before this write may still reflect the old room.
    app.cancelSync();
    await app.refresh();
    if (!canVerify() || app.cloudError) return;
    // The first fresh read may also reach the server before the write
    // commits. Allow one more check without resending the command.
    const delay = Math.max(180, 620 - (Date.now() - sent));
    await new Promise(resolve => { check = setTimeout(resolve, delay); });
    if (!canVerify()) return;
    app.cancelSync();
    await app.refresh();
    return !app.cloudError && canVerify();
  } : null;
  if (verify) check = setTimeout(() => {
    if (canVerify()) {
      app.redraw();
      app.wakeRoom();
    }
  }, 620);
  const retrySync = action === 'sync' && (() => active && app.visible && app.refreshing === sync && !app.failures);
  requests.push(send(app.wx, data, verify, retrySync));
  try { response = await Promise.race(requests); }
  finally {
    active = false;
    clearTimeout(timer);
    clearTimeout(check);
    if (pending) delete pending.acknowledge;
    if (data.commandId && app.commandAck && data.commandId === app.commandAck.id) app.commandAck = null;
    if (action === 'duetMove') app.duetAck = null;
  }
  return response;
}
module.exports = { exchange, acknowledge, accepts, message, picture };
