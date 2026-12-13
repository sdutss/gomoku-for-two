const { CanvasView, samePoint } = require('./view');
const { LocalStore } = require('./local-store');
const connection = require('./room-connection');
const rules = require('./rules');
const { Together, description } = require('./together');
const { Letters } = require('./letters');
const { PairReplay } = require('./replay');
const Play = require('./together-rules');
const { beginMove, levelFor } = require('./computer');
const { env } = require('../config');

const storageKey = 'five-for-you.room.v4';
// Both WeChat share paths default to a screen capture. Use the packaged
// invitation art even on the PIN, blind selection and letter screens.
const shareCover = 'images/invite.jpg';
const seatLabels = ['棋友一', '棋友二', '棋友', '新棋友'];
const emptyStats = () => ({ total: 0, wins: [0, 0], draws: 0 });
const emptyHistory = () => ({ items: [], stats: emptyStats(), more: false });
const day = (time) => Math.floor((time + 8 * 3600000) / 86400000);
const defaultNames = ['小熊', '小兔'];
const makeId = (prefix) => prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
const ackActions = new Set(['pairInvite', 'pairCancel', 'pairApprove', 'join', 'withdrawJoin',
  'offer', 'accept', 'decline', 'cancel', 'rematchReady', 'duetInvite', 'duetAccept', 'duetAgain', 'duetLeave', 'duetUndo', 'letterStart', 'letterSend', 'letterClose']);
const errorText = connection.message;

function partnerOnline(room, elapsed = 0) {
  const lastSeen = room.seen && room.seen[1 - room.seat];
  return room.access === 'bound' && !!(room.now && lastSeen && room.now - lastSeen + Math.max(elapsed, 0) < 42000);
}

function loadStorage(store) {
  const saved = store.load();
  const storage = {
    local: null, lastLocalBlack: null, records: {}, pending: [], feedback: true, sound: true, music: false, ...saved,
  };
  // Before individual records were scoped, only the cache itself carried the
  // bound room. Never attribute a pre-pair game to a newly arrived partner.
  const scope = game => {
    if (!game) return game;
    if (!Array.isArray(game.picks)) game = { ...game, picks: [null, null], saved: game.saved || null };
    if (game.personal || game.roomId) return game;
    return storage.boundRoom ? { ...game, roomId: storage.boundRoom } : { ...game, personal: true };
  };
  storage.local = scope(storage.local);
  for (const [id, game] of Object.entries(storage.records)) storage.records[id] = scope(game);
  return storage;
}

class RoomApp {
  constructor(platform = wx) {
    this.wx = platform;
    const device = platform.getDeviceInfo ? platform.getDeviceInfo() : platform.getSystemInfoSync && platform.getSystemInfoSync();
    this.simulator = device && device.platform === 'devtools';
    this.view = new CanvasView(platform);
    this.store = new LocalStore(platform, storageKey);
    this.storage = loadStorage(this.store);
    if (this.store.readFailed) this.toast('进度读取失败，请重开小游戏');
    this.room = { access: 'loading' };
    this.together = new Together(this);
    this.letters = new Letters(this);
    this.pairReplay = new PairReplay(this);
    this.sharedPair = this.storage.sharedPair;
    this.pairIntent = this.storage.pairIntent;
    this.history = emptyHistory();
    this.range = 0;
    this.archiveMode = 'all';
    this.historyCache = new Map();
    this.scroll = {};
    this.page = 'home';
    this.mode = 'remote';
    this.computerGame = null;
    this.selection = -1;
    this.visible = true;
    this.foregroundVisit = 1;
    this.requestNumber = 0;
    this.acceptedSnapshot = 0;
    this.historyRequest = 0;
    this.entry = {};
    if (platform.cloud) {
      try { platform.cloud.init({ env }); } catch (error) { this.cloudError = errorText(error); }
    }
    if (platform.onNetworkStatusChange) platform.onNetworkStatusChange(({ isConnected }) => {
      if (!isConnected) {
        this.cancelSync();
        this.cloudError = '网络断开了，正在等你回来';
        this.redraw();
      } else if (this.visible) this.refresh();
    });
    this.captureEntry(platform.getLaunchOptionsSync && platform.getLaunchOptionsSync());
    if (platform.showShareMenu) platform.showShareMenu();
    if (platform.onShareAppMessage) platform.onShareAppMessage(() => {
      const { offer, seat } = this.room;
      const card = offer && offer.by === seat ? this.offerCard(offer) : { title: '五子有你 · 情侣五子棋' };
      return { ...card, imageUrl: shareCover };
    });
    platform.onTouchStart((event) => this.touchStart(event));
    platform.onTouchMove((event) => this.touchMove(event));
    platform.onTouchEnd((event) => this.touchEnd(event));
    platform.onTouchCancel(() => this.cancelTouch());
    platform.onHide(() => {
      this.visible = false;
      this.cancelSync();
      this.waitingFor = null;
      const { roomId, seen, seat, access } = this.room;
      if (access === 'bound' && roomId && seen && seen[seat] && platform.cloud && platform.cloud.callFunction) {
        this.request('away', { roomId, seen: seen[seat] }).catch(() => {});
      }
      this.pollGeneration++;
      clearTimeout(this.poll);
      clearTimeout(this.earlyCheck);
      this.checkSoon = false;
      clearInterval(this.clock);
      this.poll = null;
      this.clock = null;
      this.pauseReplay();
      this.syncMusic();
      this.cancelComputerTurn();
      this.cancelTouch();
    });
    platform.onShow((event) => {
      this.captureEntry(event);
      this.foregroundVisit++;
      this.cancelSync();
      this.visible = true;
      this.syncMusic();
      this.redraw();
      this.scheduleComputerTurn();
      this.scheduleSync();
    });
    platform.onWindowResize(() => {
      this.view.resize();
      this.cancelTouch();
    });
    this.redraw();
    this.scheduleSync();
  }

  get names() {
    const names = this.room.nicknames || this.room.names || [];
    const legacy = !this.room.nicknames;
    const nicknames = [0, 1].map(index => {
      const value = names[index];
      const oldDefault = legacy && (seatLabels.includes(value) || ['宝宝', '我', '另一半'].includes(value)
        || value === ['赛赛', '濛濛'][index] && (this.room.roomId === 'home-v4' || !this.room.roomId
          || names[0] === '赛赛' && names[1] === '濛濛'));
      return oldDefault ? '' : value;
    });
    return defaultNames.map((name, seat) => nicknames[seat]
      || (nicknames[1 - seat] === name ? defaultNames[1 - seat] : name));
  }

  get partnerName() { return this.names[this.room.seat === 1 ? 0 : 1]; }

  currentGame() {
    if (this.mode === 'computer') return this.computerGame;
    return this.mode === 'local' ? this.storage.local : this.room.game;
  }

  captureEntry(event) {
    const query = event && event.query;
    if (query && (query.pair || query.review || query.offer || query.round || query.game || query.duet || query.letter)) {
      if (query.pair !== this.entry.pair) {
        this.joinName = '';
        this.touch = null;
        this.menu = null;
        if (this.room.pairPreview) this.room = { ...this.room, pairPreview: null };
      }
      this.entry = { ...query };
      if (query.pair && this.room.access !== 'waiting') {
        // Different cards from the same inviter can reuse the same pair code.
        this.pairIntent = Play.info(query.play)
          ? { kind: query.play, level: Play.validLevel(Number(query.level)) ? Number(query.level) : 0 }
          : null;
      }
      this.openedPair = null;
      this.deferredPair = null;
    }
  }

  saveStorage(next) {
    this.store.save(next);
    this.storage = next;
  }

  cacheMembership(changes) {
    const next = { ...this.storage, ...changes };
    try { this.saveStorage(next); }
    catch (_) {
      // The server has already changed rooms. Keep the isolation boundary
      // in memory even if this device cannot persist a new cache right now.
      this.storage = next;
      this.toast('本机暂时无法保存，仍可联机');
    }
  }

  redraw() {
    if (this.visible) this.view.render(this);
  }

  go(page) {
    this.navigationVersion = (this.navigationVersion || 0) + 1;
    if (page !== 'home' && page !== 'result') this.waitingFor = null;
    this.pauseReplay();
    this.cancelComputerTurn();
    this.page = page;
    this.touch = null;
    this.syncMusic();
    this.selection = -1;
    this.pressed = null;
    this.menu = null;
    this.redraw();
    if (page === 'home' && this.deferredPair && this.entry.pair === this.deferredPair) this.wakeRoom();
    if (page === 'archive') this.loadHistory();
    if (page === 'game') {
      this.scheduleComputerTurn();
      if (this.mode === 'remote' && this.room.game && this.room.game.arrivals) this.wakeRoom();
    }
  }

  toast(title) {
    this.wx.showToast({ title, icon: 'none', duration: 1750 });
  }

  sheet(options, choose, title, gameActions = false) {
    this.menu = { options, choose, title, gameActions };
    this.redraw();
  }

  closeSheet(choice) {
    const menu = this.menu;
    this.menu = null;
    const result = menu && Number.isInteger(choice) ? menu.choose(choice) : undefined;
    this.redraw();
    return result;
  }

  modal(title, content, action, confirmText = '确定') {
    this.wx.showModal({ title, content, confirmText, success: ({ confirm }) => { if (confirm) action(); } });
  }

  share(title, query) {
    // The room invitation and opening the WeChat share sheet are independent.
    // A share failure must never cause a second invitation or undo the first.
    const failed = error => {
      if (!this.visible || /cancel|取消/i.test(error && (error.errMsg || error.message))) return;
      const offer = this.room.offer;
      if (offer && query === 'offer=' + offer.id) this.toast('邀约还在棋室，可再点「微信提醒 TA」');
      else this.toast('微信分享没打开，请再试一次');
    };
    try {
      const task = this.wx.shareAppMessage({ title, query, imageUrl: shareCover });
      if (task && typeof task.catch === 'function') task.catch(failed);
    } catch (error) { failed(error); }
  }

  touchStart(event) {
    if (!event.touches || event.touches.length !== 1) { this.cancelTouch(); return; }
    const point = this.view.point(event.touches[0]);
    const button = this.view.buttonAt(point);
    this.touch = { point, button, scroll: this.view.scrollView, offset: this.view.scrollView ? this.scroll[this.view.scrollView.name] || 0 : 0, moved: false };
    if (button && button.id === 'replay-track') {
      this.touch.track = button;
      this.pauseReplay();
      this.seekAt(point.x, button);
      return;
    }
    const cell = !button && this.view.boardPoint(point);
    if (!button && this.page === 'letter' && this.letters.g && cell >= 0) {
      this.touch.mail = { id: this.letters.g.id, seq: this.letters.g.seq, cell };
      return;
    }
    if (!button && this.page === 'replay' && this.record && rules.valid(cell)) {
      const index = this.record.moves.findIndex(move => move.i === cell);
      if (index >= 0 && index < this.ply) this.touch.replay = { id: this.record.id, cell, ply: index + 1 };
      return;
    }
    if (!button && this.page === 'duet' && cell >= 0) {
      const play = this.together;
      const g = play.session;
      if (!g || !play.canPick()) { this.touch = null; return; }
      this.touch.duet = g.id;
      this.touch.seq = g.seq;
      this.touch.startCell = cell;
      this.touch.confirm = !Play.needsPair(g.position) && play.selection[0] === cell;
      if (!Play.needsPair(g.position)) play.select(cell);
    } else if (!button && rules.valid(cell) && this.page === 'game') {
      const game = this.currentGame();
      this.touch.board = game.id;
      this.touch.confirm = this.selection === cell && this.mayPlace(game);
      this.touch.startCell = cell;
      this.touch.hover = cell;
      this.tapBoard(cell, false);
      const started = this.touch;
      clearTimeout(this.loupeTimer);
      this.loupeTimer = setTimeout(() => {
        if (this.visible && this.touch === started && !started.moved && !this.menu) {
          started.magnify = true;
          this.redraw();
        }
      }, 160);
    }
    this.pressed = button && button.id;
    this.redraw();
  }

  seekAt(x, track) {
    this.setPly(Math.round((x - track.x) / track.w * this.record.moves.length));
  }

  touchMove(event) {
    const touches = event.touches && event.touches.length ? event.touches : event.changedTouches;
    if (!this.touch || !touches || touches.length !== 1) { this.cancelTouch(); return; }
    const point = this.view.point(touches[0]);
    const touch = this.touch;
    if (touch.track) { this.seekAt(point.x, touch.track); return; }
    const deltaY = point.y - touch.point.y;
    if (Math.hypot(point.x - touch.point.x, deltaY) < 9 && !touch.moved) return;
    touch.moved = true;
    if (touch.duet) {
      const play = this.together, g = play.session;
      if (g && touch.duet === g.id && touch.seq === g.seq && !Play.needsPair(g.position)) {
        play.select(this.view.boardPoint(point), true);
      }
      return;
    }
    if (touch.board) {
      touch.hover = this.view.boardPoint(point);
      this.tapBoard(touch.hover, false);
      this.redraw();
      return;
    }
    this.pressed = null;
    if (touch.scroll && touch.point.y >= touch.scroll.top && touch.point.y <= touch.scroll.bottom) {
      this.scroll[touch.scroll.name] = Math.max(0, Math.min(touch.scroll.max, touch.offset - deltaY));
    }
    this.redraw();
  }

  touchEnd(event) {
    clearTimeout(this.loupeTimer);
    const started = this.touch;
    const ended = event.changedTouches && event.changedTouches[0];
    this.touch = null;
    this.pressed = null;
    if (started && ended && started.mail && this.page === 'letter' && !this.menu) {
      const m = this.letters.g, origin = started.mail;
      const cell = this.view.boardPoint(this.view.point(ended));
      if (!started.moved && m && m.id === origin.id && m.seq === origin.seq && cell === origin.cell) this.letters.choose(cell);
      return;
    }
    if (started && ended && started.replay && this.page === 'replay' && !this.menu) {
      const target = started.replay, point = this.view.point(ended);
      if (!started.moved && this.record && target.id === this.record.id && this.view.boardPoint(point) === target.cell) {
        this.pauseReplay();
        this.setPly(target.ply);
      }
      return;
    }
    if (started && ended && started.track) {
      this.seekAt(this.view.point(ended).x, started.track);
      return;
    }
    if (started && ended && started.scroll && started.point.y >= started.scroll.top && started.point.y <= started.scroll.bottom) {
      const dy = this.view.point(ended).y - started.point.y;
      if (Math.abs(dy) >= 9 || started.moved) {
        this.scroll[started.scroll.name] = Math.max(0, Math.min(started.scroll.max, started.offset - dy));
        this.redraw();
        return;
      }
    }
    if (started && started.duet && ended && this.page === 'duet' && !this.menu) {
      const play = this.together, g = play.session;
      if (!g || started.duet !== g.id || started.seq !== g.seq || !play.canPick()) return;
      const i = this.view.boardPoint(this.view.point(ended));
      if (started.confirm && !started.moved && started.startCell === i && play.selection[0] === i) return play.commit();
      if (!started.moved || !Play.needsPair(g.position)) play.select(i, started.moved);
      return;
    }
    if (started && started.board && ended && this.currentGame() && this.currentGame().id === started.board && !this.menu) {
      const i = this.view.boardPoint(this.view.point(ended));
      this.tapBoard(i, started.confirm && !started.moved && i === started.startCell);
      this.redraw();
      return;
    }
    if (!started || !ended || started.moved) { this.redraw(); return; }
    const point = this.view.point(ended);
    if (Math.hypot(point.x - started.point.x, point.y - started.point.y) > 12) { this.redraw(); return; }
    const button = this.view.buttonAt(point);
    if (samePoint(started.button, button)) button.action();
    this.redraw();
  }

  cancelTouch() {
    clearTimeout(this.loupeTimer);
    this.touch = null;
    this.pressed = null;
    this.redraw();
  }

  clearSelection() {
    if (!this.committing) this.selection = -1;
    this.redraw();
  }

  placementFeedback(vibrate = true) {
    this.playStone();
    if (vibrate && this.visible && !this.simulator && this.storage.feedback && this.wx.vibrateShort) {
      try { this.wx.vibrateShort({ type: 'light', fail() {} }); } catch (_) {}
    }
  }

  async request(action, args, sync) {
    if (!this.wx.cloud) throw Error('此设备暂未连接云端');
    const number = ++this.requestNumber;
    const sent = Date.now();
    const data = { version: 4, tableFlow: true, expectedRoom: action === 'sync' ? undefined : this.room.roomId, action, ...args };
    // A successful board sync is also an acknowledgement. Do not make the next turn
    // wait for the original request to finish on a slow mobile connection.
    const pending = action === 'move' && this.pendingMove;
    const requests = [];
    if (sync) requests.push(new Promise(resolve => { sync.cancel = () => resolve(null); }));
    if (args.commandId) {
      requests.push(new Promise(resolve => {
        this.commandAck = { id: args.commandId, room: this.room.roomId, resolve };
      }));
    }
    if (action === 'duetMove') {
      requests.push(new Promise(resolve => {
        this.duetAck = { game: args.game, op: args.op, resolve };
      }));
    }
    let timer, check, response;
    if (pending) requests.push(new Promise(resolve => { pending.acknowledge = resolve; }));
    requests.push(new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('网络慢了些，正在核对棋室')), 6500);
    }));
    let active = true;
    const canVerify = () => active && this.visible && data.expectedRoom === this.room.roomId;
    const verify = pending || args.commandId || action === 'duetMove' ? async () => {
      if (!canVerify()) return;
      clearTimeout(check);
      // A read that started before this write may still reflect the old room.
      this.cancelSync();
      await this.refresh();
      if (!canVerify() || this.cloudError) return;
      // The first fresh read may also reach the server before the write
      // commits. Allow one more check without resending the command.
      const delay = Math.max(180, 620 - (Date.now() - sent));
      await new Promise(resolve => { check = setTimeout(resolve, delay); });
      if (!canVerify()) return;
      this.cancelSync();
      await this.refresh();
      return !this.cloudError && canVerify();
    } : null;
    if (verify) check = setTimeout(() => {
      if (canVerify()) {
        this.redraw();
        this.wakeRoom();
      }
    }, 620);
    const retrySync = action === 'sync' && (() => active && this.visible && this.refreshing === sync && !this.failures);
    requests.push(connection.send(this.wx, data, verify, retrySync));
    try { response = await Promise.race(requests); }
    finally {
      active = false;
      clearTimeout(timer);
      clearTimeout(check);
      if (pending) delete pending.acknowledge;
      if (args.commandId && this.commandAck && args.commandId === this.commandAck.id) this.commandAck = null;
      if (action === 'duetMove') this.duetAck = null;
    }
    if (sync && this.refreshing !== sync) return;
    const result = response && response.result;
    if (!result || result.error) throw Error(result && result.error || '云端没有响应');
    if (action === 'sync' && !['owner', 'waiting', 'bound', 'locked'].includes(result.access)) {
      throw Error('棋室连接未就绪，请重试');
    }
    const changedRoom = result.roomId && result.roomId !== this.room.roomId;
    const newerRevision = !changedRoom && result.revision != null && this.room.revision != null && result.revision > this.room.revision;
    if (result.access && (newerRevision || number >= this.acceptedSnapshot
      && (changedRoom || result.revision == null || this.room.revision == null || result.revision === this.room.revision))) {
      const old = this.room;
      if (result.pairPreview && args.pairCode !== this.entry.pair) delete result.pairPreview;
      this.room = result;
      if (this.visible && (old.offer && old.offer.by === old.seat || this.page === 'game' && this.mode === 'computer')
        && !changedRoom && old.access === 'bound' && !partnerOnline(old) && partnerOnline(result)) {
        this.toast('你的' + this.partnerName + '上线啦 ♡');
      }
      const rtt = Date.now() - sent;
      if (result.now && (this.clockOffset == null || rtt < 2000)) this.clockOffset = result.now - sent - rtt / 2;
      this.lastContact = Date.now();
      this.roundTrip = rtt;
      if (action === 'sync' && this.commandAck && result.roomId === this.commandAck.room
        && result.lastCommand === this.commandAck.id) this.commandAck.resolve({ result });
      const stone = this.pendingMove;
      if (action === 'sync' && stone && stone.acknowledge) {
        const confirmed = result.game && result.game.id === stone.id && result.game.moves[stone.ply];
        if (confirmed || !result.game || result.game.id !== stone.id) {
          stone.acknowledge({ result: { moved: !!confirmed && confirmed.i === stone.i && confirmed.color === stone.color } });
        }
      }
      if (action === 'sync' && this.duetAck && result.duet && this.duetAck.game === result.duet.id
        && this.duetAck.op === result.lastDuetOp) this.duetAck.resolve({ result: { confirmed: true } });
      this.acceptedSnapshot = Math.max(this.acceptedSnapshot, number);
      if (changedRoom && old.roomId) { this.historyRequest++; this.history = emptyHistory(); this.historyCache.clear(); }
      const previousRoom = this.storage.boundRoom;
      if (previousRoom && result.roomId !== previousRoom && ['owner', 'bound'].includes(result.access)) {
        const records = { ...this.storage.records };
        for (const [id, record] of Object.entries(records)) {
          if (!record.roomId && !record.personal) records[id] = { ...record, roomId: previousRoom };
        }
        this.cacheMembership({ records, pending: [], local: null,
          boundRoom: result.access === 'bound' ? result.roomId : null });
      } else if (result.access === 'bound' && !previousRoom) {
        // Unpaired records describe physical seats, not the two members of this room.
        const records = { ...this.storage.records };
        for (const [id, record] of Object.entries(records)) {
          if (!record.roomId) records[id] = { ...record, personal: true };
        }
        const pending = this.storage.pending.filter(id => records[id] && records[id].roomId === result.roomId);
        this.cacheMembership({ records, pending, boundRoom: result.roomId });
      }
      // Another device can leave one room and enter the next between two syncs.
      if (changedRoom && old.access === 'bound') {
        this.waitingFor = null;
        this.recordRequest = (this.recordRequest || 0) + 1;
        this.record = null;
        this.together.memory = null;
        this.letters.reset();
        this.together.diary = [];
        this.go('home');
        this.toast(result.access === 'owner' ? '配对已解除' : '已切换到当前棋室');
        return result;
      }
      this.together.respond(old, result);
      this.letters.respond(old, result);
      if (action === 'sync') this.pairReplay.update();
      if (!changedRoom && action === 'sync' && !result.offer && !result.game && !result.duet) {
        if (old.offer) {
          this.waitingFor = null;
          this.toast(result.declinedOffer === old.offer.id && old.offer.by === result.seat
            ? this.partnerName + '想晚点和你下' : '这次邀约已结束');
        }
        if (old.nextRound && !result.nextRound) {
          this.waitingFor = null;
          if (this.page === 'result' && this.record && this.record.id === old.nextRound.after) this.go('home');
          this.toast('这次先下到这里');
        }
      }
      const remote = this.mode === 'remote';
      const expected = this.waitingFor && result.game && (result.game.rematchOf === this.waitingFor || result.game.offerId === this.waitingFor);
      if (old.access === 'waiting' && result.access === 'owner') {
        this.rememberPair(null, null);
        if (this.page === 'pair') this.go('home');
        this.toast('这次配对申请已结束');
      }
      if (result.access === 'bound' && old.access !== 'bound') {
        const request = old.access === 'waiting' ? old : old.applicant;
        const intent = request && request.intent !== undefined ? request.intent : this.pairIntent;
        const completing = old.access === 'waiting' || old.access === 'owner' || this.storage.pairIntent;
        if (completing || this.page === 'pair') {
          this.entry = {};
          this.rememberPair(null, null);
          if (this.page === 'pair' || this.page === 'home') {
            if (result.offer && result.offer.kind) {
              this.go('home');
              if (result.offer.by === result.seat && this.visible) this.waitingFor = result.offer.id;
            } else if (intent && Play.info(intent.kind)) {
              this.together.scope = 'remote';
              this.together.detail(intent.kind, intent.level);
            } else this.go('home');
          }
          this.toast('配对成功，欢迎来到你们的棋室');
        }
      }
      if (result.access === 'owner' && this.sharedPair && result.pairing && result.pairing.code !== this.sharedPair) {
        this.rememberPair(null, null);
      }
      if (!expected && this.visible && old.offer && old.offer.by === old.seat && result.game && result.game.offerId === old.offer.id) {
        this.toast(this.partnerName + '来赴约啦 ♡');
      }
      if (expected && this.visible && ['home', 'result'].includes(this.page)) {
        this.resumeRemote();
      } else if (remote && this.page === 'game' && old.game && (!result.game || old.game.id !== result.game.id)) {
        this.selection = -1;
        if (old.game.arrivals && result.latest !== old.game.id) {
          this.go('home');
          this.toast('已离开棋桌');
          return result;
        }
        this.openRecord(old.game.id, 'result').then((record) => {
          if (!record || record.moves.length <= old.game.moves.length) return;
          const last = record.moves[record.moves.length - 1];
          if (last.color !== (record.black === result.seat ? 1 : 2)) this.playStone();
        });
      } else if (remote && this.page === 'game' && old.game && result.game
        && old.game.moves.length !== result.game.moves.length) {
        this.keepFreeSelection(result.game);
        const last = result.game.moves[result.game.moves.length - 1];
        if (last.color !== (result.game.black === result.seat ? 1 : 2)) this.playStone();

      }
    }
    return result;
  }

  async act(action, args, after) {
    if (this.busy) return false;
    this.busy = true;
    this.sending = action;
    this.sentAt = Date.now();
    this.redraw();
    try {
      const command = ackActions.has(action) ? { ...args, commandId: makeId('cmd') } : args;
      const result = await this.request(action, command);
      this.cloudError = '';
      if (after) await after(result);
      return true;
    } catch (error) {
      const message = errorText(error);
      if (error && error.feature) this.room = { ...this.room, [error.feature]: 0 };
      if (/网络|连接|timeout|fail|断网/i.test(message)) this.cloudError = message;
      this.toast(message);
      return false;
    } finally {
      this.busy = false;
      this.sending = null;
      this.redraw();
    }
  }

  wakeRoom() {
    if (!this.visible || !this.clock || !this.wx.cloud) return;
    if (this.refreshing) { this.checkSoon = true; return; }
    clearTimeout(this.earlyCheck);
    this.earlyCheck = setTimeout(() => {
      if (this.refreshing) this.checkSoon = true;
      else this.refresh();
    }, 30);
  }

  scheduleSync() {
    if (this.poll) clearTimeout(this.poll);
    if (this.clock) clearInterval(this.clock);
    const poll = async () => {
      const start = Date.now();
      await this.refresh();
      if (this.visible && generation === this.pollGeneration) schedule(Date.now() - start);
    };
    const schedule = (elapsed) => {
      const playing = this.mode === 'remote' && this.page === 'game' || this.together.remote && this.together.boardActive;
      const preparing = this.room.nextRound && this.room.nextRound.ready.some(Boolean);
      const pairing = this.room.access === 'waiting' || this.room.applicant || this.sharedPair;
      const normalDelay = this.room.access === 'loading' ? 1200 : playing || this.room.offer || preparing || this.busy ? 760
        : pairing ? 1250 : this.room.access === 'bound' ? 1600 : 4500;
      const delay = this.cloudError ? Math.min(8500, 1000 * Math.pow(2, Math.min(3, this.failures || 0))) : normalDelay;
      this.poll = setTimeout(poll, this.cloudError ? delay : Math.max(160, delay - elapsed));
    };
    const generation = this.pollGeneration = (this.pollGeneration || 0) + 1;
    poll();
    this.clock = setInterval(() => this.checkClock(), 250);
    this.checkClock();
  }

  remaining(game, local = this.mode === 'local') {
    if (!game || !game.deadline) return null;
    return Math.max(0, Math.ceil((game.deadline - Date.now() - (local ? 0 : this.clockOffset || 0)) / 1000));
  }

  startCount(game) {
    if (!game.arrivals || !game.started) return 0;
    return Math.max(0, Math.ceil((game.started - Date.now() - (this.clockOffset || 0)) / 1000));
  }

  checkClock() {
    if (!this.visible) return;
    if (this.storage.local && this.remaining(this.storage.local, true) === 0) {
      const current = this.storage.local;
      const game = { ...current, series: current.series ? { ...current.series, wins: current.series.wins.slice() } : null };
      rules.expire(game, Date.now());
      try { this.persistLocalGame(game, this.page === 'game' && this.mode === 'local'); }
      catch (error) { this.toast(errorText(error)); }
    }
    const active = this.currentGame();
    if (!active || this.page !== 'game') return;
    const left = this.remaining(active);
    const clockKey = active.id + ':' + active.moves.length + ':' + left + ':' + this.startCount(active);
    if (this.lastClockKey === clockKey) return;
    this.lastClockKey = clockKey;
    if (this.mode === 'remote') {
      if (left === 0) this.refresh();
      else if (active.arrivals && active.started && !this.startCount(active)) this.wakeRoom();
    }
    this.redraw();
  }

  // Only supersede the read. An outstanding write can still be confirmed
  // through a fresh foreground snapshot even if its own reply was lost.
  cancelSync() {
    const sync = this.refreshing;
    this.refreshing = null;
    if (sync && sync.cancel) sync.cancel();
  }

  async refresh() {
    if (!this.visible || this.refreshing) return;
    const sync = this.refreshing = {};
    try {
      const before = this.room.access;
      const visit = this.foregroundVisit;
      const board = this.page === 'game' && this.mode === 'remote' && this.room.game && this.room.game.id;
      await this.request('sync', { foreground: this.syncedVisit !== visit, board, pairCode: this.entry.pair }, sync);
      if (this.refreshing !== sync) return;
      this.syncedVisit = visit;
      this.failures = 0;
      this.cloudError = '';
      this.redraw();
      if (this.page === 'archive' && before !== 'bound' && this.room.access === 'bound') this.loadHistory();
      if (this.visible && visit === this.foregroundVisit) this.consumeEntry();
      this.flush();
    } catch (error) {
      if (this.refreshing !== sync) return;
      this.cloudError = errorText(error);
      this.failures = (this.failures || 0) + 1;
    } finally {
      if (this.refreshing === sync) this.endSync();
    }
  }

  endSync() {
    this.refreshing = null;
    if (this.checkSoon && this.visible) {
      this.checkSoon = false;
      this.wakeRoom();
    }
    const offer = this.room.offer;
    if (this.visible && !this.cloudError && !this.busy && !this.menu && this.page !== 'game'
      && offer && offer.by !== this.room.seat && this.notifiedOffer !== offer.id) {
      this.notifiedOffer = offer.id;
      if (this.page !== 'home') this.toast(this.partnerName + '想和你下一盘');
    }
    this.redraw();
  }

  consumeEntry() {
    const { access, pairing, offer, game, nextRound } = this.room;
    const entry = this.entry;
    const occupied = ['game', 'duet', 'letter', 'postPages'].includes(this.page);
    if (entry.pair) {
      if (occupied) {
        if (this.deferredPair !== entry.pair) this.toast('收到配对卡，回棋室再查看');
        this.deferredPair = entry.pair;
        return;
      }
      if (this.deferredPair && !['home', 'pair'].includes(this.page)) return;
      this.deferredPair = null;
      if (access === 'owner' && this.room.applicant && this.room.pairPreview && this.room.pairPreview.crossed) {
        this.reviewCrossedCards();
        return;
      }
      if (access === 'owner' && (!pairing || pairing.code !== entry.pair)) {
        if (this.openedPair !== entry.pair) {
          this.openedPair = entry.pair;
          this.openPair('home');
        }
        return;
      }
      if (access === 'bound' && !(this.room.pairPreview && this.room.pairPreview.sameRoom)) {
        if (this.openedPair !== entry.pair) {
          this.openedPair = entry.pair;
          this.openPair('home');
        }
        return;
      }
      if (access === 'waiting') {
        // A sync can deliver the receipt before join() returns. This is the
        // card we just applied with, not another invitation to switch to.
        if (this.openedPair === entry.pair) return this.finishJoin(this.pairPlan);
        this.openPair('home');
        this.toast('已有申请，换卡前请先撤回');
      }
      if (access === 'bound') this.toast('你们已经配对啦');
    } else if (entry.review) {
      const applicant = this.room.applicant;
      if (access === 'owner' && applicant && applicant.review === entry.review) {
        if (occupied) this.toast('TA 来申请了，回棋室就能核对');
        else this.openPair('home');
      } else this.toast(access === 'bound' ? '你们已经配对啦' : '这份配对申请已结束');
    } else if (entry.letter) {
      const m = this.room.mail;
      if (access === 'bound' && m && m.id === entry.letter) {
        if (occupied) this.toast('TA 有来信，回棋室就能看');
        else this.letters.open(m, true);
      } else this.toast('这封信已收起，可以到信箱找找');
    } else if (entry.duet || entry.offer || entry.round || entry.game) {
      const duet = this.room.duet;
      if (occupied) {
        if (offer && offer.id === entry.offer) this.notifiedOffer = offer.id;
        this.toast('回到棋室就能查看约棋');
      } else if (access === 'bound' && duet && ((entry.duet && duet.id === entry.duet) || (entry.offer && duet.offerId === entry.offer))) {
        this.together.resume();
      } else if (access === 'bound' && entry.offer && offer && entry.offer === offer.id) {
        this.go('home');
        this.notifiedOffer = offer.id;
      } else if (access === 'bound' && entry.round && nextRound && nextRound.after === entry.round) {
        this.go('home');
      } else if (access === 'bound' && game && (entry.game === game.id || (entry.offer && entry.offer === game.offerId) || (entry.round && entry.round === game.rematchOf))) {
        if (game.arrivals) this.go('home');
        else this.resumeRemote();
      } else this.toast('这次约棋已经结束啦');
    }
    this.entry = {};
  }

  async flush() {
    // Upload exactly one queued record per sync. Never hold the room heartbeat
    // or block the clock behind a delayed local-history write.
    if (this.uploading || !this.visible || this.room.access !== 'bound' || this.busy ||
        this.page === 'game' && this.mode === 'remote' || this.page === 'duet' && this.together.remote) return;
    const roomId = this.room.roomId;
    const id = this.storage.pending.find(key => {
      const game = this.storage.records[key];
      return game && !game.personal && game.roomId === roomId &&
        (!this.retryRecord || this.retryRecord[key] == null || Date.now() >= this.retryRecord[key]);
    });
    if (!id) return;
    this.uploading = id;
    try {
      await this.request('pushLocal', { record: this.storage.records[id] });
      if (roomId !== this.room.roomId || !this.storage.pending.includes(id)) return;
      this.saveStorage({ ...this.storage, pending: this.storage.pending.filter(item => item !== id) });
      if (this.retryRecord) delete this.retryRecord[id];
      if (this.visible && this.page === 'archive') this.loadHistory();
    } catch (_) {
      // Local progress remains readable. Retry later without marking a live
      // shared board as disconnected or starving the next queued record.
      this.retryRecord = { ...this.retryRecord, [id]: Date.now() + 15000 };
    } finally { this.uploading = null; }
  }

  isPartnerHere() {
    return !this.cloudError && partnerOnline(this.room, this.lastContact ? Date.now() - this.lastContact : 0);
  }

  expiryText(expires) {
    const ms = expires - Date.now() - (this.clockOffset || 0);
    if (ms <= 0) return '已过期';
    return ms < 60000 ? '不足 1 分钟' : '余 ' + Math.ceil(ms / 60000) + ' 分钟';
  }

  presenceText() {
    const { access, seat } = this.room;
    if (this.cloudError) return '暂未连接棋室';
    if (access === 'bound') return this.isPartnerHere() ? this.names[1 - seat] + ' 正在棋室' : this.partnerName + '暂时不在线';
    if (access === 'owner') return '情侣棋室 · 等另一半入座';
    if (access === 'waiting') return '等另一半确认配对';
    return access === 'locked' ? '仅限受邀的两人入座' : '正在连接棋室';
  }

  homeInfo() {
    const { game, offer, access, seat, applicant } = this.room;
    const together = this.together.homeInfo();
    if (together) return together;
    if (game && game.arrivals) return { invitation: true, title: game.offerBy === seat || game.arrivals[1 - seat] ? this.partnerName + '给你留好座啦' : '棋桌给你们留着呢', label: '去入座', detail: rules.modeFor(game.mode).detail, game,
      action: () => this.resumeRemote(), more: () => this.invitationOptions(null, game.id) };
    if (game && game.turn === seat) return { title: '轮到你落子', detail: '第 ' + (game.moves.length + 1) + ' 手', label: '继续落子', game, action: () => this.resumeRemote() };
    if (offer && this.dismissing !== offer.id) {
      const mode = rules.modeFor(offer.mode);
      const detail = offer.origin ? '从第 ' + offer.origin.ply + ' 手重下 · 双人练习' : mode.name + ' · ' + mode.detail;
      if (offer.by === seat) return { invitation: true, title: '约了' + this.partnerName + '下一盘', detail,
        more: () => this.invitationOptions(offer.id) };
      return { title: this.names[offer.by] + '想和你下一盘', detail, label: '同意开局',
        action: () => this.acceptOffer(offer), secondary: ['晚点玩', () => this.dismissOffer(offer)] };
    }
    if (game) return { title: '轮到' + this.partnerName, detail: '第 ' + (game.moves.length + 1) + ' 手', label: '查看棋局', game, action: () => this.resumeRemote() };
    if (this.room.nextRound) {
      const next = this.room.nextRound;
      const ownReady = next.ready[seat];
      return { title: this.readinessText(next), detail: rules.modeFor(next.mode).detail,
        label: ownReady ? this.isPartnerHere() ? '我已准备' : '发到微信' : '再来一局',
        action: ownReady ? this.isPartnerHere() ? null : () => this.shareRound(next) : () => this.setReady(next, true),
        secondary: ownReady ? ['撤回准备', () => this.setReady(next, false)] : ['今天先到这', () => this.rest(next.after)] };
    }
    if (this.storage.local && this.cloudError && access !== 'bound') {
      const local = this.storage.local;
      return { title: '同屏棋局', detail: '轮到 ' + this.names[local.turn], label: '继续同屏',
        game: local, local: true, action: () => this.startLocal(local.mode) };
    }
    if (access === 'bound') return { ready: true, action: () => this.invite() };
    const pairing = { label: '查看配对', action: () => this.openPair('home') };
    if (access === 'owner' && this.entry.pair) return { ...pairing, title: '收到情侣配对卡', detail: '和另一半建立专属棋室' };
    if (access === 'owner') return applicant
      ? { title: applicant.name + '想加入棋室', detail: '确认后共享棋谱与战绩', label: '核对申请', action: () => this.openPair('home'),
        secondary: ['暂不接受', () => this.approvePair(false)] }
      : this.room.pairing && this.room.pairing.blocked
        ? { title: '对方已有配对', detail: '对方解除原配对后，可以重新打开这张卡', label: '分享配对卡', action: () => this.pairOwner(),
          secondary: ['撤回卡片', () => this.revokePair()] }
      : this.sharedPair && !this.revokingPair && this.room.pairing && this.sharedPair === this.room.pairing.code
        ? { title: '等另一半加入', detail: '等 TA 打开并申请 · ' + this.expiryText(this.room.pairing.expires), label: '分享配对卡', action: () => this.pairOwner(),
          secondary: ['撤回卡片', () => this.revokePair()] }
        : { title: '另一个座位留给 TA', detail: '首次配对，一起拥有这间棋室', label: '邀请另一半', action: () => this.pairOwner(),
          secondary: ['选个称呼', () => this.editName()] };
    if (access === 'waiting') return { ...pairing, title: '等另一半确认', detail: '核对码 ' + String(this.room.pin || '').toUpperCase() + (this.room.expires ? ' · ' + this.expiryText(this.room.expires) : '') };
    if (this.entry.pair) return { ...pairing, title: '收到配对卡', detail: '申请加入双人棋室' };
    if (access === 'locked') return { ...pairing, title: '等另一半的配对卡', detail: '打开 TA 发来的微信卡片入座' };
    if (this.cloudError) return { title: '棋室暂未连上', detail: '可以重新连接，也可以先玩同屏或人机',
      label: '重新连接', action: () => this.refresh() };
    return { title: '双人对弈', detail: '接通后即可约棋', label: '连接中…', action: null };
  }

  invitationOptions(offerId, gameId) {
    const offer = this.room.offer;
    this.sheet(['今天先不下了','再发一次微信邀请'], choice => {
      if (choice === 1) {
        if (gameId && this.room.game && this.room.game.id === gameId) return this.share('你的座位还在，等你来下棋', 'game=' + gameId);
        if (offer && this.room.offer && this.room.offer.id === offerId) return this.together.shareOffer(offer);
        return this.toast('邀约已更新，回棋室看看吧');
      }
      this.waitingFor = null;
      return gameId ? this.rest(null, gameId) : this.act('cancel', { offer: offerId });
    }, '这次约棋');
  }

  leaveTable() {
    this.go('home');
    this.refresh();
  }

  async dismissOffer(offer) {
    if (this.busy || offer.by === this.room.seat) return;
    this.dismissing = offer.id;
    this.waitingFor = null;
    try {
      const ok = await this.act('decline', { offer: offer.id });
      if (!ok) {
        this.dismissing = null;
        this.redraw();
        await this.refresh();
      }
    } finally {
      this.dismissing = null;
      this.redraw();
    }
  }

  get pairPlan() {
    if (this.room.access === 'waiting' && this.room.intent !== undefined) return this.room.intent;
    const applicant = this.room.applicant;
    if (applicant && !this.entry.pair) {
      if (applicant.intent !== undefined) return applicant.intent;
      return this.room.pairing && this.sharedPair === this.room.pairing.code ? this.storage.pairIntent : null;
    }
    return this.pairIntent;
  }

  togetherTitle() { return this.pairPlan ? description(this.pairPlan.kind, this.pairPlan.level) : ''; }

  openPair(back) {
    this.scroll.pair = 0;
    this.pairBack = back;
    this.go('pair');
  }

  approvePair(accept) {
    const applicant = this.room.applicant;
    if (!applicant) return;
    const pin = applicant.pin;
    const intent = accept && this.pairPlan && Play.info(this.pairPlan.kind) ? this.pairPlan : null;
    const apply = () => {
      if (!this.room.applicant || this.room.applicant.pin !== pin) return this.toast('申请已变更，请重新核对');
      return this.act('pairApprove', { pin, accept, intent }, () => {
        if (!accept) { this.rememberPair(null, null); this.go('home'); this.toast('这份申请已结束'); }
      });
    };
    if (!accept) return this.modal('婉拒这份申请？', '之前的配对卡也会失效，你可以重新邀请。', apply, '婉拒');
    const message = applicant.name + ' · 核对码 ' + pin.toUpperCase() + '。配对后共享棋室和新棋谱。';
    const plan = intent ? '\n也会邀请 TA 玩「' + description(intent.kind, intent.level) + '」，等 TA 点头再开始。' : '';
    return this.modal('确认是你的另一半？', message + plan, apply, '确认配对');
  }

  pairOwner() {
    const { applicant, pairing } = this.room;
    if (applicant) return this.openPair('home');
    if (pairing && pairing.expires > Date.now() + (this.clockOffset || 0)) {
      const intent = this.pairIntent;
      this.rememberPair(pairing.code, intent);
      this.wakeRoom();
      const extra = intent && Play.info(intent.kind) ? '&play=' + intent.kind + '&level=' + intent.level : '';
      this.share(extra ? '和我配对，一起玩' + description(intent.kind, intent.level) : '另一张椅子留给你，来开间情侣棋室吧', 'pair=' + pairing.code + extra);
      this.redraw();
    }
    else return this.act('pairInvite', {}, () => this.toast('配对卡已更新，可以发给另一半了'));
  }

  rememberPair(code, intent) {
    this.sharedPair = code;
    this.pairIntent = intent;
    try { this.saveStorage({ ...this.storage, sharedPair: code, pairIntent: intent || null }); }
    catch (_) { this.toast('本机空间不足，邀请仍可继续'); }
  }

  remindOwner() {
    if (this.room.access !== 'waiting' || !this.room.review) return this.refresh();
    this.share('我来啦，一起核对配对申请吧', 'review=' + this.room.review);
  }

  withdrawJoin() {
    const pin = this.room.pin;
    this.modal('撤回这份申请？', '对方将不能再确认这一份申请。', () => {
      if (this.room.access === 'waiting' && this.room.pin === pin)
        this.act('withdrawJoin', { pin }, () => { this.rememberPair(null, null); this.go('home'); });
    }, '撤回');
  }

  async revokePair() {
    const pairing = this.room.pairing;
    if (!pairing || this.busy) return;
    this.revokingPair = true;
    this.go('home');
    try {
      const ok = await this.act('pairCancel', { code: pairing.code }, () => {
        this.rememberPair(null, null);
        this.toast('配对卡已撤回');
      });
      if (!ok) await this.refresh();
    } finally {
      this.revokingPair = false;
      this.redraw();
    }
  }

  reviewCrossedCards() {
    this.entry = {};
    this.pairIntent = this.storage.pairIntent || null;
    if (this.page !== 'pair') this.openPair('home');
    this.toast('TA 也申请了，核对一次就好');
  }

  pairGuest() {
    const code = this.entry.pair;
    if (!code || !this.room.pairPreview || !this.room.pairPreview.inviter) return this.refresh();
    const intent = this.pairIntent || null;
    return this.act('join', { code, name: this.joinName || '', intent }, result => {
      if (this.entry.pair !== code) return;
      if (result.crossed && this.room.applicant) return this.reviewCrossedCards();
      this.finishJoin(intent);
    });
  }

  finishJoin(intent) {
    this.rememberPair(null, intent);
    this.entry = {};
    this.joinName = '';
  }

  confirmUnbind() {
    if (this.room.access !== 'bound') return;
    const id = this.room.roomId;
    this.modal('解除与' + this.partnerName + '的配对？', '双方都会离开这间棋室。原有对局、棋谱、回忆和来信将无法再打开。重新配对会新建棋室。', async () => {
      const done = await this.act('unbind', { expectedRoom: id }, () => {
        this.openedPair = null;
        if (this.entry.pair) this.consumeEntry();
      });
      if (done && this.entry.pair) await this.refresh();
    }, '解除配对');
  }

  editJoinName() {
    this.chooseNickname(this.joinName, value => { this.joinName = value; this.redraw(); });
  }

  chooseNickname(current, save) {
    this.sheet([...defaultNames.map(label => label === current ? label + ' ✓' : label), '自己填写'], index => {
      if (index < defaultNames.length) return save(defaultNames[index]);
      this.wx.showModal({ title: '你的昵称', editable: true, placeholderText: current || '输入平时用的称呼',
        success: ({ confirm, content }) => {
          const value = String(content || '').trim();
          if (confirm && value) save(Array.from(value).slice(0, 12).join(''));
        } });
    }, '选个称呼');
  }

  toggleFeedback() {
    try { this.saveStorage({ ...this.storage, feedback: !this.storage.feedback }); }
    catch (error) { this.toast(errorText(error)); }
    this.redraw();
  }

  audioTrack(key, src, loop, volume) {
    if (!this[key] && this.wx.createInnerAudioContext) {
      const audio = this.wx.createInnerAudioContext();
      audio.loop = loop;
      audio.volume = volume;
      audio.src = src;
      this[key] = audio;
    }
    return this[key];
  }

  playStone() {
    if (!this.visible || !this.storage.sound) return;
    try {
      const track = this.audioTrack('stoneAudio', 'audio/stone.wav', false, .72);
      if (track) { track.stop(); track.play(); }
    } catch (_) {}
  }

  syncMusic() {
    const playing = this.visible && this.page === 'game' && this.storage.music;
    try {
      if (playing) {
        const track = this.audioTrack('musicAudio', 'audio/room.mp3', true, .32);
        if (track) track.play();
      } else if (this.musicAudio) this.musicAudio.pause();
    } catch (_) {}
  }

  toggleAudio(key) {
    try {
      this.saveStorage({ ...this.storage, [key]: !this.storage[key] });
      if (key === 'sound') this.playStone();
      else this.syncMusic();
    } catch (error) { this.toast(errorText(error)); }
    this.redraw();
  }

  editName() {
    if (!['owner', 'bound'].includes(this.room.access)) return;
    this.chooseNickname(this.names[this.room.seat], name => this.act('profile', { name }, () => this.toast('你的称呼已设为' + name)));
  }

  get preferredMode() { return this.chosenMode || this.room.lastMode || 'classic'; }

  startMenu() {
    this.go('modes');
  }

  selectMode(id) { this.startLocal(id); }

  invite(mode = this.preferredMode) {
    if (this.together.table) return this.together.resume();
    if (this.room.game) { this.resumeRemote(); return; }
    if (this.room.offer) return;
    const visit = this.foregroundVisit;
    const navigation = this.navigationVersion;
    return this.act('offer', { mode, requireAcceptance: true }, result => {
      this.chosenMode = null;
      if (!this.visible || this.foregroundVisit !== visit || this.navigationVersion !== navigation || this.page !== 'home') return;
      if (result.game) this.resumeRemote();
      else if (result.offer && result.offer.by === result.seat && this.room.offer && this.room.offer.id === result.offer.id) {
        this.waitingFor = result.offer.id;
        if (!this.isPartnerHere()) {
          const card = this.offerCard(result.offer);
          this.share(card.title, card.query);
        }
      }
    });
  }

  offerCard(offer) {
    const title = offer.kind ? '留了一局「' + description(offer.kind,offer.level) + '」等你，一起玩吧' : '和我下盘' + rules.modeFor(offer.mode).name;
    return { title: offer.origin ? '还记得第 ' + offer.origin.ply + ' 手吗？我们从这里重下吧' : title, query: 'offer=' + offer.id };
  }

  leaveBoard() {
    const game = this.currentGame();
    this.go('home');
    if (game && game.deadline) this.toast('离开仍会计时，还剩 ' + this.remaining(game) + ' 秒');
    this.refresh();
  }

  practiceNotice() {
    if (this.mode === 'computer') return '练习会保留，回来还能接着下。';
    const local = this.storage.local;
    if (local && local.deadline) return '同屏棋钟仍会计时，剩余 ' + this.remaining(local, true) + ' 秒，离开可能超时。';
    return '同屏棋局会保存在本机。';
  }

  acceptOffer(offer) {
    if (offer.kind) return this.together.accept(offer);
    const visit = this.foregroundVisit;
    const navigation = this.navigationVersion;
    const accept = () => this.act('accept', { offer: offer.id }, () => {
      if (this.visible && this.foregroundVisit === visit && this.navigationVersion === navigation
        && this.room.game && this.room.game.offerId === offer.id) this.resumeRemote();
    });
    if ((this.page === 'game' && this.mode !== 'remote') || this.together.boardActive) {
      this.modal('现在入座？', rules.modeFor(offer.mode).name + ' · ' + rules.modeFor(offer.mode).detail + '。' +
        (this.together.boardActive ? '这盘会留在本机。' : this.practiceNotice()), accept, '入座');
    } else return accept();
  }

  joinFromPractice(gameId) {
    const join = () => {
      if (!this.room.game || this.room.game.id !== gameId) { this.toast('这次约棋已经结束啦'); return; }
      this.resumeRemote();
    };
    if (this.page === 'game' && this.mode !== 'remote') {
      this.modal('去赴约啦？', this.practiceNotice(), join, '去入座');
    } else join();
  }

  resumeRemote() { this.mode = 'remote'; this.go('game'); }

  startLocal(mode = 'slow') {
    if (this.committing) return;
    try {
      if (this.storage.local && rules.modeFor(this.storage.local.mode).id !== mode) this.toast('继续已有的同屏棋局');
      if (!this.storage.local) {
        const black = this.storage.lastLocalBlack === null ? (Math.random() < .5 ? 0 : 1) : 1 - this.storage.lastLocalBlack;
        const local = rules.createGame(makeId('local'), 'local', black, Date.now(), null, [], mode);
        local.seatNames = this.names.slice();
        local.personal = this.room.access !== 'bound';
        if (!local.personal) local.roomId = this.room.roomId;
        this.saveStorage({ ...this.storage, local, lastLocalBlack: black });
      }
      this.mode = 'local';
      this.go('game');
    } catch (error) { this.toast(errorText(error)); }
  }

  startComputer(level, black = 0) {
    this.computerGame = {
      ...rules.createGame(makeId('computer'), 'computer', black, Date.now()),
      difficulty: levelFor(level).id,
    };
    this.mode = 'computer';
    this.go('game');
  }

  leaveComputer() {
    const leave = () => {
      this.computerGame = null;
      this.go('computer');
    };
    if (this.computerGame && this.computerGame.moves.length) {
      this.modal('结束这局练习？', '结束后可以重新选择难度。', leave, '结束练习');
    } else leave();
  }

  cancelComputerTurn() {
    clearTimeout(this.computerTurn);
    this.computerTurn = null;
  }

  scheduleComputerTurn() {
    const game = this.computerGame;
    if (this.computerTurn || !this.visible || this.mode !== 'computer' || this.page !== 'game'
      || !game || game.ended || game.turn !== 1) return;
    const search = beginMove(game.moves, game.black === 1 ? 1 : 2, game.difficulty);
    const deadline = Date.now() + 4200;
    let best = null;
    const think = () => {
      this.computerTurn = null;
      if (!this.visible || this.mode !== 'computer' || this.page !== 'game' || this.computerGame !== game) return;
      const until = Date.now() + 8;
      let step;
      do {
        step = search.next();
        if (!step.done && Number.isInteger(step.value)) best = step.value;
      } while (!step.done && Date.now() < until);
      if (!step.done && (best === null || Date.now() < deadline)) {
        this.computerTurn = setTimeout(think, 0);
        return;
      }
      const move = step.done ? step.value : best;
      if (!step.done) search.return();
      if (move === null) return;
      this.placeComputerGame(game, move);
      this.placementFeedback(false);
      this.redraw();
    };
    this.computerTurn = setTimeout(think, 150);
  }

  placeComputerGame(game, i) {
    const next = { ...game, moves: game.moves.slice() };
    rules.place(next, game.turn, i, Date.now());
    this.updateComputerGame(next);
  }

  updateComputerGame(game) {
    this.computerGame = game;
    this.keepFreeSelection(game);
    if (game.ended) {
      this.record = game;
      this.recordPage('result');
    } else this.scheduleComputerTurn();
  }

  keepFreeSelection(game) {
    if (game.moves.some((move) => move.i === this.selection)) this.selection = -1;
  }

  mayPlace(game) {
    return this.mode === 'local' || game.turn === (this.mode === 'computer' ? 0 : this.room.seat);
  }

  tapBoard(i, confirm = true) {
    if (!rules.valid(i) || this.committing || this.page !== 'game') return;
    const game = this.currentGame();
    if (!game || game.ended || game.arrivals || game.moves.some((move) => move.i === i)) return;
    if (this.remaining(game) === 0) { this.checkClock(); return; }
    if (confirm && this.selection === i && this.mayPlace(game)) return this.commitBoard(game, i);
    else this.selection = i;
  }

  async commitBoard(state, i) {
    if (this.mode === 'remote' && this.busy) return;
    if (this.mode === 'remote' && this.cloudError) {
      this.toast('选点已保留，重新连接后再确认');
      return;
    }
    this.committing = true;
    if (this.mode === 'remote') {
      this.pendingMove = { id: state.id, ply: state.moves.length, i, color: state.turn === state.black ? 1 : 2 };
      this.selection = -1;
      this.placementFeedback();
      this.redraw();
    }
    let success = false;
    try {
      if (this.mode === 'computer') {
        this.placeComputerGame(state, i);
        success = true;
      } else if (this.mode === 'local') {
        const next = { ...state, moves: state.moves.slice(),
          series: state.series ? { ...state.series, wins: state.series.wins.slice() } : null };
        rules.place(next, state.turn, i, Date.now());
        this.persistLocalGame(next);
        success = true;
      } else {
        const args = { game: state.id, ply: state.moves.length, i };
        let recorded = false;
        const replied = await this.act('move', args, (result) => {
          recorded = result.moved === true;
          if (!recorded) this.selection = -1;
        });
        success = replied && recorded;
        if (!replied) {
          await this.refresh();
          const current = this.currentGame();
          if (current && current.id === state.id && current.moves[state.moves.length]
            && current.moves[state.moves.length].i === i && current.moves[state.moves.length].color === this.pendingMove.color) success = true;
          if (current && current.id === state.id && current.moves.length === state.moves.length && this.page === 'game') this.selection = i;
          else this.selection = -1;
        }
      }
    } catch (error) { this.toast(errorText(error)); }
    finally {
      const optimistic = !!this.pendingMove;
      this.pendingMove = null;
      this.committing = false;
      if (success) {
        this.selection = -1;
        if (!optimistic) this.placementFeedback();
      }
      this.redraw();
    }
  }

  persistLocalGame(game, showResult = true) {
    if (this.storage.records[game.id]) return;
    if (game.ended) {
      this.saveStorage({ ...this.storage, local: null,
        records: { ...this.storage.records, [game.id]: game }, pending: game.personal && this.room.access === 'bound' ? this.storage.pending : [...new Set([...this.storage.pending, game.id])] });
      if (showResult) {
        this.record = game;
        this.ply = game.moves.length;
        this.go('result');
      }
      this.refresh();
    } else this.saveStorage({ ...this.storage, local: game });
  }

  gameMenu() {
    const game = this.currentGame();
    if (!game || this.committing) return;
    if (this.mode === 'computer') {
      this.sheet(['选择难度', '认输'], (choice) => {
        if (!choice) this.leaveComputer();
        else this.modal('结束这局练习？', '认输后可以回放本局。', () => {
          const current = this.computerGame;
          if (!current || current.ended || this.page !== 'game') return;
          const next = { ...current };
          rules.finish(next, 1, '认输', Date.now());
          this.updateComputerGame(next);
        }, '认输');
      }, '人机对战', true);
      return;
    }
    const local = this.mode === 'local';
    const options = ['返回棋室', local ? '双方和棋' : '请求和棋', '认输'];
    if (!local && !this.isPartnerHere()) options.push('微信提醒另一半回来');
    this.sheet(options, (choice) => {
      if (choice === 3) { this.share('回棋室，接着下我们的棋', 'game=' + game.id); return; }
      if (!choice) { this.go('home'); return; }
      const draw = choice === 1;
      const title = draw ? (local ? '双方同意和棋？' : '发出和棋请求？') : (local ? this.names[game.turn] + '确认认输？' : '确认认输？');
      this.modal(title, draw && !local ? '等' + this.partnerName + '同意后结算。' : '这盘棋将保存到棋谱。', () => {
        if (!local) { this.act(draw ? 'draw' : 'resign', { game: game.id }); return; }
        try {
          const current = this.storage.local;
          if (!current || this.mode !== 'local' || this.page !== 'game' || current.id !== game.id
            || current.moves.length !== game.moves.length || current.ended) return;
          const next = { ...current, series: current.series ? { ...current.series, wins: current.series.wins.slice() } : null };
          const now = Date.now();
          if (!rules.expire(next, now)) rules.finish(next, draw ? null : 1 - current.turn, draw ? '双方和棋' : '认输', now);
          this.persistLocalGame(next);
        } catch (error) { this.toast(errorText(error)); }
      });
    }, '对局菜单', true);
  }

  answerDraw() {
    const game = this.currentGame();
    if (!game) return;
    this.sheet(['同意和棋', '继续下棋'], (choice) => this.act(choice ? 'declineDraw' : 'acceptDraw', { game: game.id }));
  }

  async loadHistory(more = false) {
    const number = ++this.historyRequest;
    this.historyLoading = true;
    const days = this.range, mode = this.archiveMode;
    const filter = [this.room.roomId, this.room.access, days, mode].join('/');
    const cache = this.historyCache.get(filter);
    if (this.historyFilter !== filter) {
      this.history = cache ? cache.history : emptyHistory();
      this.historyOffset = cache ? cache.offset : 0;
      this.historyFilter = filter;
    }
    this.historyFailure = false;
    let data = emptyHistory();
    let fetched = false;
    const offset = more ? this.historyOffset || 0 : 0;
    try {
      if (this.room.access === 'bound') {
        const result = await this.request('history', { days, mode, offset });
        data = result.history;
        fetched = true;
      }
    } catch (error) {
      if (number === this.historyRequest) {
        this.toast(errorText(error));
        this.historyFailure = true;
      }
    } finally {
      if (number === this.historyRequest) {
        if (this.historyFailure && cache) {
          this.historyLoading = false;
          this.redraw();
          return;
        }
        const previous = more && fetched ? this.history.items.filter(row => !row.pending && !row.personal) : [];
        this.historyOffset = offset + data.items.length;
        const items = [...new Map([...previous, ...data.items].map(row => [row.id, row])).values()];
        const seen = new Set(items.map((row) => row.id));
        for (const record of Object.values(this.storage.records)) {
          if (record.personal && this.room.access === 'bound') {
            if (mode === 'local' && (!days || day(Date.now()) - day(record.ended) < days) && !seen.has(record.id)) {
              items.push({ ...rules.summarize(record), personal: true, seatNames: record.seatNames || defaultNames });
            }
            continue;
          }
          if ((record.roomId && record.roomId !== this.room.roomId) || seen.has(record.id) || (fetched && !this.storage.pending.includes(record.id))
            || (mode !== 'all' && mode !== 'local') || (days && day(Date.now()) - day(record.ended) >= days)) continue;
          const row = rules.summarize(record);
          items.push({ ...row, pending: !record.personal && this.storage.pending.includes(record.id) });
          data.stats.total++;
          if (row.winner === null) data.stats.draws++;
          else data.stats.wins[row.winner]++;
        }
        items.sort((a, b) => b.ended - a.ended);
        const recent = new Map((data.recent || []).map(row => [row.id, row]));
        for (const row of items) {
          if (!row.personal && row.source !== 'practice' && (row.winner === 0 || row.winner === 1)) recent.set(row.id, row);
        }
        this.history = { ...data, items, recent: [...recent.values()].sort((a, b) => b.ended - a.ended).slice(0, 8) };
        if (!this.historyFailure) this.historyCache.set(filter, { history: this.history, offset: this.historyOffset });
        this.historyLoading = false;
        this.redraw();
      }
    }
  }

  setRange(days) {
    this.range = days;
    this.scroll.archive = 0;
    this.loadHistory();
  }

  setArchiveMode(mode) {
    if (this.archiveMode === mode) return;
    this.archiveMode = mode;
    this.scroll.archive = 0;
    this.redraw();
    this.loadHistory();
  }

  async openRecord(id, page) {
    const oldPage = this.page, navigation = this.navigationVersion;
    const next = this.room.nextRound;
    if (page === 'replay' && next && next.ready[this.room.seat]) {
      const ok = await this.setReady(next, false);
      if (!ok || this.navigationVersion !== navigation) return;
      if (this.room.game) { this.toast('新一局已留座，回棋室即可入座'); return; }
    }
    const token = this.recordRequest = (this.recordRequest || 0) + 1;
    let record = this.storage.records[id];
    try {
      if (record && record.roomId && this.room.roomId && record.roomId !== this.room.roomId) throw Error('棋谱来自另一间棋室');
      if (this.room.access === 'bound' && !(record && record.personal) && !this.storage.pending.includes(id)) {
        try { record = (await this.request('record', { id })).record; }
        catch (error) { if (!record) throw error; }
      }
      if (!record) throw Error('暂时找不到棋谱');
      if (token !== this.recordRequest || this.page !== oldPage || this.navigationVersion !== navigation) return;
      this.record = record;
      this.recordPage(page);
      return record;
    } catch (error) {
      this.toast(errorText(error));
      if (this.page === 'game' && !this.currentGame()) this.go('home');
    }
  }

  recordPage(page) {
    if (page === 'replay') this.replayReturn = this.page === 'result' ? 'result' : 'archive';
    this.ply = this.record.moves.length;
    this.go(page);
  }

  setPly(ply) {
    this.ply = Math.max(0, Math.min(ply, this.record.moves.length));
    this.redraw();
  }

  pauseReplay() {
    clearInterval(this.playback);
    this.playback = null;
  }

  toggleReplay() {
    if (this.playback) {
      this.pauseReplay();
      this.redraw();
      return;
    }
    const total = this.record.moves.length;
    if (this.ply >= total) this.ply = 0;
    this.playback = setInterval(() => {
      if (this.ply + 1 >= total) this.pauseReplay();
      this.setPly(this.ply + 1);
    }, 420);
    this.redraw();
  }

  readinessText(next) {
    if (next.ready[this.room.seat]) return '你已准备，等' + this.partnerName + '确认';
    if (next.ready[1 - this.room.seat]) return this.partnerName + '已准备，等你确认';
    return '两人准备好就开局';
  }

  setReady(next, ready) {
    const visit = this.foregroundVisit;
    if (ready) this.waitingFor = next.after;
    else this.waitingFor = null;
    return this.act('rematchReady', { after: next.after, ready }, result => {
      if (ready && result.game && this.visible && this.foregroundVisit === visit && this.page !== 'game') this.resumeRemote();
    });
  }

  shareRound(next) { this.share('下一局，等你准备好就开始', 'round=' + next.after); }

  rest(after, game) {
    this.waitingFor = null;
    return this.act('rest', { after, game }, () => this.go('home'));
  }

  replayResult() {
    const show = () => { this.recordPage('replay'); this.toggleReplay(); };
    const next = this.room.nextRound;
    if (next && next.after === this.record.id && next.ready[this.room.seat]) {
      this.waitingFor = null;
      return this.act('rematchReady', { after: next.after, ready: false }, result => { if (!result.game) show(); else this.resumeRemote(); });
    }
    show();
  }

  rematch() {
    const game = this.record;
    const mode = game.mode === 'series' ? 'timed45' : rules.modeFor(game.mode).id;
    if (game.source === 'computer') this.startComputer(game.difficulty, 1 - game.black);
    else if (game.source === 'local') this.startLocal(mode);
    else {
      const next = this.room.nextRound;
      if (next && next.after === game.id) return next.ready[this.room.seat] ? undefined : this.setReady(next, true);
      if (this.room.game && this.room.game.rematchOf === game.id) this.resumeRemote();
      else this.go('home');
    }
  }
}

module.exports = RoomApp;
