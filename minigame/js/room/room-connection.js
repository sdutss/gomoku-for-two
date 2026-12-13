'use strict';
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
  if (action === 'away') return result.ok;
  if (result.access === 'locked') return action === 'sync';
  if (!['owner', 'bound', 'waiting'].includes(result.access)) return false;
  if (!result.roomId || ![0, 1].includes(result.seat)) return false;
  if (result.game && !Array.isArray(result.game.moves)) return false;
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
  if (verify && (await verify())) throw Error('暂未核对到这次操作，请刷新后重试');
  throw Error('网络不稳，暂未收到棋室确认');
}
module.exports = { send, message };
