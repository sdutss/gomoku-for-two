const crypto = require('crypto');
const rules = require('./room-rules');
const together = require('./together');
const playRules = require('./together-rules');
const letters = require('./letters');
const { requireRule: check } = rules;

const legacyRoom = 'home-v4';
const documentKey = (prefix, value) => prefix + crypto.createHash('sha256').update(value).digest('hex').slice(0, 30);
const key = (prefix) => prefix + '-' + crypto.randomBytes(12).toString('hex');
const codeTtl = 30 * 60 * 1000;
// Covers one 6.5 s request plus the next poll. Only foreground boards renew
// this lease, and both seats must still report after the countdown.
const boardLease = 10000;
const day = (time) => Math.floor((time + 8 * 3600000) / 86400000);

function newRoom(id, owner) {
  return {
    id, owner, guest: '', nicknames: ['', ''], nicknameVersion: 1, seen: [0, 0], pairing: null, applicant: null,
    offer: null, game: null, lastBlack: null, latest: null, keepsake: null,
    history: [], puzzle: null, solved: [], revision: 0, seriesWait: null, nextRound: null,
  };
}

// Older rooms stored generic seat labels along with user-entered names.
const seatLabels = ['棋友一', '棋友二', '棋友', '新棋友'];

function restoreNicknames(room) {
  const names = room.nicknames || room.names || ['', ''];
  const original = ['赛赛', '濛濛'];
  const oldDefaults = !room.nicknameVersion && (room.id === legacyRoom || room.names
    || original.every((value, seat) => value === names[seat]));
  room.nicknames = [0, 1].map(seat => {
    const value = names[seat] || '';
    return !room.nicknameVersion && (seatLabels.includes(value) || oldDefaults && value === original[seat]) ? '' : value;
  });
  if (!room.nicknameVersion && room.applicant && (seatLabels.includes(room.applicant.name)
    || oldDefaults && room.applicant.name === original[1])) room.applicant.name = '';
  room.nicknameVersion = 1;
}

const defaultNames = ['小熊', '小兔'];

function displayNames(nicknames) {
  return defaultNames.map((name, seat) => nicknames[seat]
    || (nicknames[1 - seat] === name ? defaultNames[1 - seat] : name));
}

// Older clients didn't send a play selection. A plain invitation on a new
// client sends null, which must not inherit a different card's selection.
function applicationInfo(applicant) {
  const info = applicant.intent === undefined ? {} : { intent: applicant.intent };
  if (applicant.review) info.review = applicant.review;
  return info;
}

function waitingSnapshot(roomId, target) {
  restoreNicknames(target);
  const nicknames = [target.nicknames[0], target.applicant.name];
  return { access: 'waiting', roomId, seat: 1, nicknames, names: displayNames(nicknames), pin: target.applicant.pin, expires: target.pairing.expires, ...applicationInfo(target.applicant) };
}

function missing(error) {
  return error && (
    error.code === 'DATABASE_DOCUMENT_NOT_EXIST'
    || /document(?: with .*?)? (?:does not exist|not found|not exists)|文档不存在/i.test(error.message || error.errMsg || '')
  );
}

function encode(payload) {
  return { data: { payload: JSON.stringify(payload) } };
}

async function load(ref) {
  try {
    const response = await ref.get();
    return response.data && response.data.payload ? JSON.parse(response.data.payload) : null;
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

function name(value, fallback) {
  return Array.from(String(value || '').trim()).slice(0, 12).join('') || fallback;
}

function invitationRoom(code) {
  if (typeof code !== 'string') return null;
  if (/^[a-f0-9]{24}$/.test(code)) return legacyRoom;
  const match = /^(home-v4|r[a-f0-9]{30})[.]([a-f0-9]{24})$/.exec(code);
  return match && match[1];
}

function crossedCards(room, target, now) {
  return !!(target && room.applicant && room.applicant.uid === target.owner && room.pairing && room.pairing.expires > now);
}

function validCard(room, code, now) {
  return room && !room.guest && room.pairing && room.pairing.code === code && room.pairing.expires > now;
}

async function membership(doc, uid, now) {
  const ref = doc(documentKey('u', uid));
  let member = await load(ref);
  if (!member) {
    const legacy = await load(doc(legacyRoom));
    const original = legacy && (legacy.owner === uid || legacy.guest === uid);
    member = { roomId: original ? legacyRoom : documentKey('r', uid) };
    if (!original && legacy && legacy.applicant && legacy.applicant.uid === uid && legacy.pairing && legacy.pairing.expires > now) {
      member.pending = { roomId: legacyRoom, code: legacy.pairing.code };
    }
    await ref.set(encode(member));
  }
  return { member, ref };
}

function nextRoundAfter(game) {
  return { after: game.id, mode: game.mode === 'series' ? 'timed45' : rules.modeFor(game.mode).id,
    black: 1 - game.black, ready: [false, false] };
}

function openTable(game) {
  game.arrivals = [0, 0];
  game.started = 0;
  game.deadline = 0;
}

// Only a foreground, rendered board can renew its seat. A room heartbeat is insufficient.
function syncTable(room, seat, board, now) {
  const game = room.game;
  if (!game || !game.arrivals) return false;
  const arrivals = game.arrivals;
  const expired = arrivals.some((at) => !at || now - at > boardLease);
  const wasStarting = !!game.started;
  if (expired) game.started = 0;
  if (board !== game.id) {
    const changed = !!arrivals[seat] || wasStarting;
    arrivals[seat] = 0;
    game.started = 0;
    return changed;
  }
  arrivals[seat] = now;
  if (arrivals.every((at) => at && now - at <= boardLease)) {
    if (!game.started) game.started = now + 3000;
    else if (arrivals.every(at => at >= game.started)) {
      game.started = now;
      const seconds = rules.modeFor(game.mode).seconds;
      game.deadline = seconds ? game.started + seconds * 1000 : 0;
      room.lastMode = game.mode;
      delete game.arrivals;
    }
  }
  return true;
}

// Only confirm commands that return an ordinary room snapshot. Keep receipts
// private to their sender. An old WeChat retry must not re-open a declined card.
const confirmedActions = new Set([
  'pairInvite', 'pairCancel', 'pairApprove', 'join', 'withdrawJoin',
  'offer', 'accept', 'decline', 'cancel', 'rematchReady', 'duetInvite',
  'duetAccept', 'duetAgain', 'duetLeave', 'duetUndo', 'letterStart', 'letterSend', 'letterClose'
]);

function receipt(room, seat) {
  const list = room.commands && room.commands[seat];
  return list && list[0] || null;
}

// A transaction can commit before its reply is lost. Never run the command
// twice or fall back to a normal sync, which can renew a card or change a game.
async function recover(db, uid, event, now = Date.now()) {
  const command = confirmedActions.has(event.action) && typeof event.commandId === 'string'
    && /^[a-z0-9-]{6,70}$/.test(event.commandId);
  const move = event.action === 'duetMove' && typeof event.op === 'string'
    && /^[a-z0-9-]{6,64}$/.test(event.op);
  if (!uid || !event.expectedRoom || !(command || move)) return null;
  return db.runTransaction(async (tx) => {
    const read = id => load(tx.collection('duo').doc(id));
    const member = await read(documentKey('u', uid));
    if (!member || member.roomId !== event.expectedRoom) return null;
    const room = await read(member.roomId);
    if (!room) return null;
    const seat = uid === room.owner ? 0 : uid === room.guest ? 1 : -1;
    if (seat < 0) return null;
    if (command && receipt(room, seat) !== event.commandId) return null;
    if (move && (!room.duet || room.duet.id !== event.game || !room.duet.receipts
      || room.duet.receipts[seat] !== event.op)) return null;
    if (member.pending) {
      if (event.action !== 'join' || member.pending.code !== event.code) return null;
      const target = await read(member.pending.roomId);
      if (!validCard(target, event.code, now) || !target.applicant || target.applicant.uid !== uid) return null;
      return { ...waitingSnapshot(member.roomId, target), now, revision: room.revision, lastCommand: event.commandId };
    }
    if (event.action === 'join') return null;
    room.id = member.roomId;
    restoreNicknames(room);
    return snapshot(room, seat, now);
  });
}

function snapshot(room, seat, now) {
  return {
    access: room.guest ? 'bound' : 'owner',
    roomId: room.id, seat, now, nicknames: room.nicknames, names: displayNames(room.nicknames),
    seen: room.seen.map((time, i) => room.away && room.away[i] ? 0 : time),
    revision: room.revision, lastCommand: receipt(room, seat),
    pairing: seat === 0 ? room.pairing : null,
    applicant: seat === 0 && room.applicant && room.pairing && room.pairing.expires > now
      ? { name: displayNames([room.nicknames[0], room.applicant.name])[1], pin: room.applicant.pin, ...applicationInfo(room.applicant) } : null,
    offer: room.offer && room.offer.expires > now ? room.offer : null,
    declinedOffer: room.declinedOffer || null,
    lastMode: room.lastMode || 'classic', nextRound: room.nextRound, game: room.game, latest: room.latest, keepsake: room.keepsake, seriesWait: room.seriesWait || null,
    puzzle: room.puzzle, solved: room.solved,
    mail: room.mail || null, letterVersion: 1, recordChange: room.recordChange || null,
    playVersion: 1, duet: together.visible(room.duet), bridges: room.bridges || [],
    lastDuetOp: room.duet && room.duet.receipts ? room.duet.receipts[seat] : null,
  };
}

function history(room, event, now) {
  const days = event.days === 7 || event.days === 30 ? event.days : 0;
  const mode = ['local', 'remote', 'practice'].includes(event.mode) ? event.mode : 'all';
  const today = day(now);
  const rows = room.history.filter((row) => {
    return (mode === 'all' || row.source === mode) && (!days || today - day(row.ended) < days);
  });
  const stats = { total: 0, wins: [0, 0], draws: 0 };
  for (const row of rows) {
    if (row.source === 'practice') continue;
    stats.total++;
    if (row.winner === null) stats.draws++;
    else stats.wins[row.winner]++;
  }
  const offset = Number.isSafeInteger(event.offset) ? Math.max(0, event.offset) : 0;
  const recent = rows.filter(row => row.source !== 'practice' && (row.winner === 0 || row.winner === 1)).slice(0, 8);
  return { items: rows.slice(offset, offset + 16), more: offset + 16 < rows.length, stats, recent };
}

async function dispatch(db, uid, event, now = Date.now()) {
  check(uid, '请从微信打开');
  if (event.action === 'who') return { self: uid };
  return db.runTransaction(async (tx) => {
    const doc = (id) => tx.collection('duo').doc(id);
    const { member, ref } = await membership(doc, uid, now);
    const root = doc(member.roomId);
    const saved = await load(root);
    check(saved || member.roomId === documentKey('r', uid), '暂时找不到你的棋室');
    const room = saved || newRoom(member.roomId, uid);
    room.id = member.roomId;
    restoreNicknames(room);
    const seat = uid === room.owner ? 0 : uid === room.guest ? 1 : -1;
    check(seat >= 0, '请从自己的棋室进入');
    const action = event.action;
    if (event.expectedRoom && event.expectedRoom !== room.id) check(false, '棋室已变更，请刷新后再试');
    const track = event.commandId && confirmedActions.has(action);
    if (track) check(typeof event.commandId === 'string' && /^[a-z0-9-]{6,70}$/.test(event.commandId), '操作已失效，请重试');
    const remember = () => {
      if (!track) return;
      if (!room.commands) room.commands = [[], []];
      room.commands[seat] = [event.commandId, ...room.commands[seat]].slice(0, 12);
    };
    const repeated = track && room.commands && room.commands[seat].includes(event.commandId);
    if (action === 'unbind') {
      check(room.guest && event.expectedRoom === room.id, '配对关系已变更');
      const users = [room.owner, room.guest];
      const other = await membership(doc, users[1 - seat], now);
      check(other.member.roomId === room.id, '配对关系已变更');
      let mine;
      for (const [index, user] of users.entries()) {
        const fresh = newRoom(documentKey('r', key('room')), user);
        fresh.nicknames[0] = room.nicknames[index];
        fresh.pairing = { code: fresh.id + '.' + key('pair').slice(5), expires: now + codeTtl };
        await doc(fresh.id).set(encode(fresh));
        await (index === seat ? ref : other.ref).set(encode({ roomId: fresh.id }));
        if (index === seat) mine = fresh;
      }
      return snapshot(mine, 0, now);
    }
    if (action === 'away') {
      if (room.guest && room.id === event.roomId && room.seen[seat] === event.seen) {
        if (!room.away) room.away = [false, false];
        room.away[seat] = true;
        syncTable(room, seat, null, now);
        room.revision++;
        await root.set(encode(room));
      }
      return { ok: true };
    }
    let pendingRoom;
    if (member.pending) {
      pendingRoom = await load(doc(member.pending.roomId));
      if (!validCard(pendingRoom, member.pending.code, now) || !pendingRoom.applicant || pendingRoom.applicant.uid !== uid) {
        delete member.pending;
        await ref.set(encode(member));
      }
    }
    if (repeated && !member.pending) return snapshot(room, seat, now);
    if (member.pending) {
      if (action === 'withdrawJoin' && !repeated) {
        check(event.pin === pendingRoom.applicant.pin, '这份申请已更新');
        pendingRoom.applicant = null;
        pendingRoom.revision++;
        await doc(member.pending.roomId).set(encode(pendingRoom));
        delete member.pending;
        await ref.set(encode(member));
        remember();
        room.revision++;
        await root.set(encode(room));
        return snapshot(room, 0, now);
      }
      if (action === 'sync' || repeated || (action === 'join' && event.code === member.pending.code)) {
        return { ...waitingSnapshot(room.id, pendingRoom), now, revision: room.revision, lastCommand: receipt(room, 0) };
      }
      check(false, '请等对方确认当前配对申请');
    }
    if (action === 'join') {
      check(!room.guest, '你已经和另一半配对了');
      const targetId = invitationRoom(event.code);
      check(targetId && targetId !== room.id, '请打开另一半发来的有效配对卡');
      const targetRef = doc(targetId);
      const target = await load(targetRef);
      // Simultaneous applications between the same two people collapse into the
      // first accepted request. The second person still has to verify the PIN.
      if (crossedCards(room, target, now)) return { ...snapshot(room, 0, now), crossed: true };
      check(validCard(target, event.code, now), '配对卡已失效，请对方重新邀请');
      check(!target.applicant || target.applicant.uid === uid, '对方正在确认一份配对申请');
      check(!room.applicant || !room.pairing || room.pairing.expires <= now, '请先处理自己收到的配对申请');
      const nickname = name(event.name, room.nicknames[0]);
      restoreNicknames(target);
      target.applicant = { uid, name: nickname, pin: key('pin').slice(4, 10), review: key('review') };
      if (event.intent !== undefined) {
        const intent = event.intent;
        check(intent === null || playRules.info(intent.kind) && playRules.validLevel(intent.level), '配对卡里的玩法已更新');
        target.applicant.intent = intent && { kind: intent.kind, level: intent.kind === 'bridge' ? intent.level : 0 };
      }
      target.revision++;
      member.pending = { roomId: targetId, code: event.code };
      room.nicknames[0] = nickname;
      room.pairing = null;
      room.applicant = null;
      remember();
      room.revision++;
      await targetRef.set(encode(target));
      await root.set(encode(room));
      await ref.set(encode(member));
      return { ...waitingSnapshot(room.id, target), now, revision: room.revision, lastCommand: receipt(room, 0) };
    }

    if (room.nextRound === undefined) {
      const last = room.history.find((row) => row.source === 'remote' || row.source === 'practice');
      room.nextRound = last && !room.game && !(room.offer && room.offer.expires > now) ? nextRoundAfter(last) : null;
    }
    if (!room.lastMode) {
      const last = room.history.find(row => row.source === 'remote');
      if (last && last.mode) room.lastMode = last.mode === 'series' ? 'timed45' : last.mode;
    }
    let pairingChanged = false;
    let pairPreview;
    if (action === 'sync' && !room.guest) {
      if (!validCard(room, room.pairing && room.pairing.code, now)) {
        room.pairing = { code: room.id + '.' + key('pair').slice(5), expires: now + codeTtl };
        room.applicant = null;
        pairingChanged = true;
      }
      if (event.pairCode && event.pairCode !== room.pairing.code) {
        const targetId = invitationRoom(event.pairCode);
        const target = targetId && await load(doc(targetId));
        if (target) restoreNicknames(target);
        pairPreview = crossedCards(room, target, now) ? { crossed: true } : validCard(target, event.pairCode, now)
          ? { inviter: displayNames(target.nicknames)[0], inviterNickname: target.nicknames[0], expires: target.pairing.expires } : { expired: true };
      }
    }
    if (action === 'sync' && room.guest && event.pairCode) {
      const targetId = invitationRoom(event.pairCode);
      if (targetId === room.id) pairPreview = { sameRoom: true };
      else {
        const target = targetId && await load(doc(targetId));
        if (validCard(target, event.pairCode, now)) {
          pairPreview = { blocked: true };
          if (!target.pairing.blocked) {
            target.pairing.blocked = true;
            target.revision++;
            await doc(targetId).set(encode(target));
          }
        } else pairPreview = { expired: true };
      }
    }
    const tableChanged = action === 'sync' && syncTable(room, seat, event.board, now);
    let readinessExpired = false;
    if (['sync', 'rematchReady', 'duetAgain', 'duetInvite', 'offer'].includes(action)) {
      for (const round of [room.nextRound, room.duet && room.duet.ended && room.duet]) {
        if (!round) continue;
        for (const member of [0, 1]) {
          if (round.ready[member] && now - room.seen[member] >= 42000) {
            round.ready[member] = false;
            readinessExpired = true;
          }
        }
      }
    }

    function recordId(value) {
      check(typeof value === 'string' && /^(local|game)-[a-z0-9-]{6,70}$/.test(value), '棋谱标识无效');
      return room.id === legacyRoom ? 'v4-' + value : documentKey('g', room.id + '/' + value);
    }
    async function getRecord(id) {
      check(room.history.some((item) => item.id === id), '找不到这盘棋');
      const game = await load(doc(recordId(id)));
      check(game, '找不到这盘棋');
      return game;
    }
    async function saveRecord(game) {
      const summary = rules.summarize(game);
      const old = room.history.findIndex((row) => row.id === game.id);
      if (old === -1) room.history.unshift(summary);
      else room.history[old] = summary;
      room.history.sort((a, b) => b.ended - a.ended);
      if (game.source !== 'practice') {
        const latest = room.history.find((row) => row.source !== 'practice');
        room.latest = latest ? latest.id : null;
      }
      if (summary.revealed || summary.saved) room.keepsake = summary;
      await doc(recordId(game.id)).set(encode(game));
    }
    async function settle() {
      if (!room.game || !room.game.ended) return;
      await saveRecord(room.game);
      if (room.game.source === 'remote') room.lastBlack = room.game.black;
      if (room.game.series && !room.game.series.done) {
        room.seriesWait = { id: room.game.id, ready: [false, false], wins: room.game.series.wins.slice() };
      } else room.seriesWait = null;
      room.nextRound = nextRoundAfter(room.game);
      room.game = null;
    }

    if (room.guest && ['sync', 'move', 'resign', 'draw', 'acceptDraw', 'declineDraw'].includes(action)
      && rules.expire(room.game, now)) {
      await settle();
      room.seen[seat] = now;
      if (room.away) room.away[seat] = false;
      room.revision++;
      await root.set(encode(room));
      return snapshot(room, seat, now);
    }

    if (typeof action === 'string' && action.startsWith('letter')) {
      check(room.guest && event.expectedRoom === room.id, '请先回到你们的棋室');
      const mailbox = id => doc(documentKey('l', room.id + '/' + id));
      const read = await letters.handle(room, seat, event, now, {
        key: () => key('letter'),
        record: getRecord,
        read: id => load(mailbox(id)),
        write: (id, data) => mailbox(id).set(encode(data)),
      });
      if (read) return read;
    } else if (typeof action === 'string' && action.startsWith('duet')) {
      check(room.guest && event.expectedRoom === room.id, '请先回到你们的棋室');
      if (action === 'duetHistory') return { items: room.duetHistory || [] };
      if (action === 'duetRecord') {
        check((room.duetHistory || []).some(item => item.id === event.id), '找不到这份回忆');
        return { record: await load(doc(documentKey('d', room.id + '/' + event.id))) };
      }
      await together.handle(room, seat, event, now, game =>
        doc(documentKey('d', room.id + '/' + game.id)).set(encode(game)));
    } else if (action === 'pairInvite') {
      check(seat === 0 && !room.guest, '棋室已完成配对');
      if (!room.pairing || room.pairing.expires <= now) {
        room.pairing = { code: room.id + '.' + key('pair').slice(5), expires: now + codeTtl };
        room.applicant = null;
      }
    } else if (action === 'pairCancel') {
      check(!room.guest && seat === 0 && room.pairing && room.pairing.code === event.code, '这张配对卡已失效');
      room.applicant = null;
      room.pairing = { code: room.id + '.' + key('pair').slice(5), expires: now + codeTtl };
    } else if (action === 'pairApprove') {
      check(typeof event.accept === 'boolean', '请确认是否与对方配对');
      check(seat === 0 && !room.guest && room.applicant && room.pairing
        && room.pairing.expires > now && event.pin === room.applicant.pin, '配对申请已更新');
      const guest = await membership(doc, room.applicant.uid, now);
      check(guest.member.pending && guest.member.pending.code === room.pairing.code
        && guest.member.pending.roomId === room.id, '配对申请已更新');
      delete guest.member.pending;
      if (event.accept) {
        guest.member.roomId = room.id;
        room.guest = room.applicant.uid;
        room.nicknames[1] = room.applicant.name;
        if (event.intent) {
          const { kind, level } = event.intent;
          const original = room.applicant.intent;
          check(original === undefined || original && original.kind === kind && original.level === level, '申请的玩法已变更，请重新核对');
          await together.handle(room, seat, { action: 'duetInvite', kind, level }, now);
        }
      }
      await guest.ref.set(encode(guest.member));
      room.applicant = null;
      room.pairing = null;
    } else if (!['sync', 'profile'].includes(action)) {
      check(room.guest, '请先完成双人配对');
      if (action === 'history') return { history: history(room, event, now) };
      if (action === 'record') return { record: rules.visibleGame(await getRecord(event.id), seat) };
      if (['offer', 'accept', 'rematchReady', 'seriesReady'].includes(action)) {
        check(!room.duet || (room.duet.ended && !room.duet.ready.some(Boolean)), '你们还有一盘没下完');
        if (action === 'offer' && room.duet) room.duet = null;
        if (action === 'accept' && room.game && room.game.offerId === event.offer) return snapshot(room, seat, now);
        check(action !== 'accept' || !room.offer || !room.offer.kind, '请用新版小游戏打开这份邀请');
      }
      let acceptId = action === 'accept' ? event.offer : null;
      if (action === 'offer' && room.offer && room.offer.expires > now && event.tableFlow && room.offer.tableFlow) {
        if (!room.offer.requireAcceptance && !event.requireAcceptance && room.offer.by !== seat && room.offer.mode === event.mode && !event.origin && !room.offer.origin) acceptId = room.offer.id;
        else return snapshot(room, seat, now);
      }
      if (action === 'offer' && !acceptId) {
        check(!room.game, '已有一盘正在下的棋');
        check(!room.offer || room.offer.expires <= now, '已有待处理的邀约');
        let origin = null;
        if (event.origin) {
          const original = await getRecord(event.origin.id);
          const ply = event.origin.ply;
          check(Number.isInteger(ply) && ply > original.startPly && ply <= original.moves.length, '请先选一手');
          origin = { id: original.id, ply };
        }
        room.seriesWait = null;
        room.nextRound = null;
        room.declinedOffer = null;
        room.offer = { id: key('offer'), by: seat, expires: now + codeTtl, origin, tableFlow: !!event.tableFlow, requireAcceptance: !!event.requireAcceptance,
          mode: origin ? 'slow' : event.mode === 'series' ? 'timed45' : rules.modeFor(event.mode).id };
      } else if (action === 'cancel' && room.game && room.game.arrivals
        && room.game.offerId === event.offer && room.game.offerBy === seat) {
        room.game = null;
      } else if (acceptId || ['decline', 'cancel'].includes(action)) {
        const offer = room.offer;
        check(offer && offer.id === (acceptId || event.offer) && offer.expires > now, '邀约已失效');
        check(action === 'cancel' ? offer.by === seat : offer.by !== seat, '请由对应一方处理');
        if (acceptId) {
          const original = offer.origin ? await getRecord(offer.origin.id) : null;
          const prefix = original ? original.moves.slice(0, offer.origin.ply - 1) : [];
          const black = original ? original.black : room.lastBlack === null ? crypto.randomBytes(1)[0] % 2 : 1 - room.lastBlack;
          room.game = rules.createGame(key('game'), original ? 'practice' : 'remote', black,
            now, offer.origin, prefix, rules.modeFor(offer.mode).id);
          room.game.offerId = offer.id;
          room.game.offerBy = offer.by;
          if (event.tableFlow && offer.tableFlow) openTable(room.game);
          else room.lastMode = room.game.mode;
        }
        if (action === 'decline') room.declinedOffer = offer.id;
        room.offer = null;
      } else if (action === 'rematchReady') {
        check(typeof event.after === 'string' && typeof event.ready === 'boolean', '请重新确认下一局');
        if (room.game && room.game.rematchOf === event.after) return snapshot(room, seat, now);
        const next = room.nextRound;
        check(!room.game && next && next.after === event.after, '棋室已更新，请返回棋室查看');
        next.ready[seat] = event.ready;
        if (!next.tableFlow) next.tableFlow = [false, false];
        next.tableFlow[seat] = !!event.tableFlow;
        room.seen[seat] = now;
        if (next.ready.every(Boolean)) {
          room.game = rules.createGame(key('game'), 'remote', next.black, now, null, [], next.mode);
          room.game.rematchOf = next.after;
          if (next.tableFlow.every(Boolean)) openTable(room.game);
          else room.lastMode = room.game.mode;
          room.nextRound = null;
          room.seriesWait = null;
        }
      } else if (action === 'rest') {
        if (room.game && room.game.arrivals && (room.game.id === event.game || room.game.rematchOf === event.after && event.after)) {
          room.game = null;
        } else if (room.nextRound && room.nextRound.after === event.after) {
          room.nextRound = null;
        } else check(!room.game && !room.nextRound, '棋室已更新');
      } else if (action === 'seriesReady') {
        const wait = room.seriesWait;
        check(wait && wait.id === event.id && !room.game, '这场系列赛已更新');
        wait.ready[seat] = true;
        if (wait.ready.every(Boolean)) {
          const previous = await getRecord(wait.id);
          room.game = rules.createGame(key('game'), 'remote', 1 - previous.black,
            now, null, [], 'series', previous.series);
          room.nextRound = null;
          room.seriesWait = null;
        }
      } else if (action === 'move') {
        const active = room.game && room.game.id === event.game;
        const game = active ? room.game : await getRecord(event.game);
        const played = game.moves[event.ply];
        if (played && played.i === event.i && played.color === (seat === game.black ? 1 : 2)) {
          return { ...snapshot(room, seat, now), moved: true };
        }
        check(active && event.ply === game.moves.length, '棋局已更新，请重新选点');
        check(!game.arrivals, '等双方入座后开局');
        rules.place(game, seat, event.i, now);
        await settle();
      } else if (['resign', 'draw', 'acceptDraw', 'declineDraw'].includes(action)) {
        check(room.game && room.game.id === event.game, '棋局已更新');
        check(!room.game.arrivals, '对局尚未开始');
        rules.resultAction(room.game, seat, action, now);
        await settle();
      } else if (action === 'pushLocal') {
        check(event.record && !event.record.personal && (!event.record.roomId || event.record.roomId === room.id),
          '这份同屏棋谱只保存在原来的棋室');
        const game = rules.validateLocalRecord(event.record, now);
        if (!room.history.some((row) => row.id === game.id)) await saveRecord(game);
      } else if (action === 'pick' || action === 'favorite') {
        const record = await getRecord(event.id);
        const ply = event.ply;
        check(Number.isInteger(ply) && ply > record.startPly && ply <= record.moves.length, '请选择有效的一手');
        if (action === 'pick') {
          check(record.source !== 'practice', '请选一盘正式对局');
          check(!record.picks.every((pick) => pick !== null) || record.picks[seat] === ply, '双方已揭晓');
          record.picks[seat] = ply;
        } else record.saved = ply;
        record.markVersion = (record.markVersion || 0) + 1;
        room.recordChange = { id: record.id, version: record.markVersion };
        await saveRecord(record);
        room.revision++;
        await root.set(encode(room));
        return { ...snapshot(room, seat, now), record: rules.visibleGame(record, seat) };
      } else if (action === 'puzzleStart') {
        check(!room.puzzle || room.puzzle.status === 'solved', '你们还有一道正在解的棋题');
        room.puzzle = rules.createPuzzle(key('puzzle'), event.puzzleId, seat);
      } else if (action === 'puzzleMove') {
        const puzzle = room.puzzle;
        check(puzzle && puzzle.id === event.id, '残局进度已更新');
        const repeated = (event.step === 0 || event.step === 2) && puzzle.moves[event.step]
          && puzzle.moves[event.step].i === event.i && seat === (event.step === 0 ? puzzle.by : 1 - puzzle.by);
        if (repeated) return snapshot(room, seat, now);
        check(event.step === puzzle.moves.length, '残局进度已更新');
        rules.solveMove(puzzle, seat, event.i);
        if (puzzle.status === 'solved' && !room.solved.includes(puzzle.puzzleId)) room.solved.push(puzzle.puzzleId);
      } else if (action === 'puzzleRetry') {
        check(room.puzzle && room.puzzle.id === event.id && room.puzzle.status === 'retry', '残局已更新');
        room.puzzle = rules.createPuzzle(key('puzzle'), room.puzzle.puzzleId, room.puzzle.by);
      } else if (action === 'pushPuzzle') {
        const puzzle = rules.createPuzzle('upload', event.puzzleId, 0);
        check(Array.isArray(event.moves) && event.moves.length === 3, '残局记录无效');
        rules.solveMove(puzzle, 0, event.moves[0].i);
        check(puzzle.moves[1] && puzzle.moves[1].i === event.moves[1].i, '残局应手不一致');
        rules.solveMove(puzzle, 1, event.moves[2].i);
        check(puzzle.status === 'solved', '残局尚未解开');
        if (!room.solved.includes(puzzle.puzzleId)) room.solved.push(puzzle.puzzleId);
      } else check(false, '当前操作暂不可用');
    } else if (action === 'profile') {
      room.nicknames[seat] = name(event.name, room.nicknames[seat]);
    }
    remember();
    const heartbeat = action === 'duetAgain' || now - room.seen[seat] >= 18000 || action === 'sync' && event.foreground === true ||
      action !== 'sync' && room.away && room.away[seat];
    if (room.away && (heartbeat || action !== 'sync')) room.away[seat] = false;
    if (heartbeat) room.seen[seat] = now;
    if (action !== 'sync' || readinessExpired || tableChanged || pairingChanged) room.revision++;
    if (action !== 'sync' || readinessExpired || tableChanged || pairingChanged || heartbeat) await root.set(encode(room));
    const result = snapshot(room, seat, now);
    if (pairPreview) result.pairPreview = pairPreview;
    if (action === 'move') result.moved = true;
    return result;
  });
}

module.exports = { dispatch, recover };
