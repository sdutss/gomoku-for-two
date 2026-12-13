'use strict';

const Play = require('./together-rules');
const { message } = require('./room-connection');
const makeId = () => 'duet-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
const titles = { remote: '异地一起', local: '同屏双人', solo: '自己练习' };
const details = {
  bridge: '你们是搭档。黑白各补一两颗，让两条方向不同的五连穿过同一颗金心。每条线只用一颗金心。卡住时可以看提示。',
  join: '两个人都执黑。一个人先挑一行，另一个人在高亮行里选一个空点。白鹭应手后交换分工。抢在白鹭前连五就一起赢。',
  sync: '各自选一个空点，锁定后一起亮棋。同点会变成双方都能用的同心子。同轮都连五就一起赢。暗选后不能悔棋。\n还可以试试一起点灯。两次选中同一点，再同一轮连五。',
  offer:
    '双选轮里，给自己的棋提两个不同的空点，让对方挑一个留下。双方各下一手后，下一轮各自自由落子。两种轮次交替，先连五就赢。',
  tide: '每方最多留八颗。落第九颗时，先移走金圈里的旧子，再判连五。本手不能点回原处。第 42 手还没人连五就和棋。',
};
const examples = {
  join: [
    [
      '一起连五',
      'B5 B2 C5 C2 D5 D2 E5 E2',
      '黑白都差一颗，选第 5 行，再落 F5。',
      ['F5', 'F5'],
      '第 5 行的 F5 帮你们抢先连五',
    ],
    [
      '守住这一行',
      'A3 B3 C6 C3 E4 D3 B7 E3',
      '白鹭的四连只留一处空点。试试让搭档守住 F3。',
      ['F3', 'F3'],
      'F3 挡住了白鹭，下一轮换人选行',
    ],
  ],
  sync: [
    [
      '同点双赢',
      'C5 E3 D5 E4 F5 E6 G5 E7',
      '两个人都选 E5，看看这颗同心子会帮谁赢。',
      ['E5', 'E5'],
      'E5 接上两条线，你们一起赢了',
    ],
    [
      '错开也能赢',
      'B5 B6 C5 C6 D5 D6 E5 E6',
      '黑棋选 F5，白棋选 F6。同轮都连五算谁赢？',
      ['F5', 'F6'],
      '点位不同，同一轮连五也能一起赢',
    ],
  ],
  offer: [
    [
      '两边都是五',
      'C5 E3 D5 E4 E5 F3 F5 G3',
      '黑棋提出 B5 和 G5。白棋不论选哪处都能守住吗？',
      ['B5 G5', 'B5'],
      'B5 和 G5 都接得上，选哪边黑棋都赢',
    ],
    [
      '看穿诱饵',
      'C5 B5 D5 A3 E5 F2 F5 C2',
      '黑棋提出 G5 和 H5。白棋替黑棋留下哪一颗才能挡住五连？',
      ['G5 H5', 'H5'],
      '留下 H5，中间还差一颗 G5',
    ],
  ],
  tide: [
    [
      '看似连五',
      'C5 A1 D5 C3 E5 E3 F5 G3 A9 I3 C9 A7 I9 B2 H8 I8',
      '预选 G5，留意 C5 会先消失。',
      ['G5'],
      'C5 先离开了，连在一起的只有四颗',
    ],
    [
      '这次连五',
      'B2 A1 C5 C3 D5 E3 E5 G3 F5 I3 A9 A7 H8 B4 C9 I8',
      '还是选 G5，这次最早落下的是 B2。',
      ['G5'],
      '移走的是 B2，C5 到 G5 刚好连五',
    ],
  ],
};

function description(kind, level) {
  const item = Play.info(kind);
  if (!item) return '双人对弈';
  return item.name + (kind === 'bridge' && Play.validLevel(level) ? ' · 第 ' + (level + 1) + ' 关' : '');
}

class Together {
  constructor(app) {
    this.app = app;
    this.kind = 'bridge';
    this.level = 0;
    this.scope = 'local';
    this.selection = [];
    this.diary = [];
    this.note = '';
  }

  get remote() {
    return this.scope === 'remote' && !this.example;
  }
  get title() {
    return description(this.kind, this.level);
  }
  get session() {
    if (this.example) return this.example.game;
    if (this.remote) return this.app.room.duet;
    return this.slot();
  }
  get info() {
    return Play.info(this.kind);
  }
  get boardActive() {
    return this.app.page === 'duet';
  }
  get namespace() {
    const a = this.app;
    return a.room.access === 'bound'
      ? a.room.roomId
      : (a.room.access === 'loading' && a.storage.boundRoom) || 'device';
  }
  slotKey(kind = this.kind, level = this.level, namespace = this.namespace) {
    return [namespace, this.scope, kind, kind === 'bridge' ? level : 0].join('/');
  }
  slot(kind = this.kind, level = this.level) {
    const slots = this.app.storage.duets || {};
    return slots[this.slotKey(kind, level)] || slots[this.slotKey(kind, level, 'device')];
  }
  hasSolved(level) {
    if (this.remote) return (this.app.room.bridges || []).includes(level);
    const solved = this.app.storage.bridges || {};
    return !!(solved[this.slotKey('bridge', level)] || solved[this.slotKey('bridge', level, 'device')]);
  }
  names(game = this.session) {
    if (!game) return this.app.names;
    if (game.scope === 'solo') return game.kind === 'bridge' ? ['黑方', '白方'] : ['你', '小兔'];
    return game.seatNames || this.app.names;
  }
  clear() {
    this.selection = [];
    this.note = '';
    this.cue = '';
  }
  showHub(scope) {
    this.example = null;
    const { room, storage } = this.app;
    const remote =
      room.access === 'bound' || room.access === 'waiting' || (room.access === 'loading' && storage.boundRoom);
    this.scope = scope || (remote ? 'remote' : 'local');
    this.app.go('plays');
  }
  get focusLevel() {
    if (this.remote && this.table && this.table.kind === 'bridge') return this.table.level;
    if (!this.remote) {
      const unfinished = Play.bridges
        .map((_, n) => this.slot('bridge', n))
        .filter((g) => g && !g.ended)
        .sort((a, b) => (b.touched || b.started) - (a.touched || a.started));
      if (unfinished.length) return unfinished[0].level;
    }
    return Math.max(
      0,
      Play.bridges.findIndex((_, n) => !this.hasSolved(n))
    );
  }
  detail(kind, level) {
    if (!Play.info(kind)) return;
    this.example = null;
    this.kind = kind;
    this.level = Play.validLevel(level) ? level : kind === 'bridge' ? this.focusLevel : 0;
    this.app.scroll.playDetail = 0;
    this.app.go('playDetail');
  }
  selectScope(scope) {
    this.scope = scope;
    this.app.redraw();
  }
  open() {
    this.clear();
    this.app.go('duet');
  }
  back() {
    if (this.example) {
      this.example = null;
      this.app.go('playDetail');
      return;
    }
    if (this.remote) {
      this.app.go('home');
      return;
    }
    this.app.go('playDetail');
  }
  showRules() {
    this.app.wx.showModal({
      title: this.title,
      content:
        details[this.kind] +
        (this.remote ? '\n离开棋盘也能续下，这局不限时。' : '\n点一下预选，再点原处或确认按钮落子。'),
      showCancel: false,
    });
  }
  chooseCue() {
    const g = this.session,
      seq = g.seq;
    this.app.sheet(
      ['攻 · 试着连起来', '守 · 帮我挡一下', '不说，靠默契'],
      (index) => {
        if (!this.session || this.session.id !== g.id || this.session.seq !== seq) return;
        this.cue = ['攻', '守', ''][index];
        this.app.redraw();
      },
      '给搭档一个字'
    );
  }
  restart() {
    const id = this.session.id;
    this.app.modal(
      '重新开始？',
      '这盘的进度会清空，其他玩法不受影响。',
      () => {
        if (this.boardActive && this.session && this.session.id === id && !this.remote) this.startLocal(true);
      },
      '重开'
    );
  }
  hint() {
    const app = this.app,
      level = this.level;
    app.wx.showModal({
      title: Play.bridges[level].name + ' · 小提示',
      content: Play.bridges[level].clue,
      confirmText: '看走法',
      cancelText: '再想想',
      success: (res) => {
        if (!res.confirm || !this.boardActive || this.level !== level) return;
        const a = Play.suggest(level);
        app.wx.showModal({
          title: '在 ' + a.heart + ' 相遇',
          content: '从本关开局走起\n黑棋落在 ' + a.black.join('、') + '\n白棋落在 ' + a.white.join('、'),
          showCancel: false,
        });
      },
    });
  }

  save(game) {
    const app = this.app;
    if (this.example) {
      this.example.game = game;
      return true;
    }
    const key = this.slotKey(this.kind, this.level, game.namespace || this.namespace);
    const duets = { ...app.storage.duets, [key]: { ...game, touched: Date.now() } };
    const next = { ...app.storage, duets };
    if (game.position.result) {
      if (game.position.result.why === 'bridge') next.bridges = { ...next.bridges, [key]: true };
      const history = (next.playDiary || []).filter((g) => g.id !== game.id);
      next.playDiary = [{ ...game, past: [], namespace: game.namespace || this.namespace }, ...history].slice(
        0,
        24
      );
    }
    try {
      app.saveStorage(next);
      return true;
    } catch (e) {
      app.toast('本机空间不足，请稍后重试');
      return false;
    }
  }
  startLocal(force = false) {
    const old = this.slot();
    if (old && !force && !old.ended) {
      this.open();
      return;
    }
    const black =
      this.scope === 'solo' || this.kind === 'bridge' ? 0 : old && old.ended ? 1 - old.black : old ? old.black : 0;
    const g = Play.create(
      makeId(),
      this.kind,
      this.level,
      black,
      this.scope,
      Math.floor(Math.random() * 1e9),
      Date.now()
    );
    g.seatNames = this.names(g).slice();
    g.namespace = this.namespace;
    if (this.save(g)) this.open();
  }
  startExample(index) {
    const [name, points, tip, steps, lesson] = examples[this.kind][index];
    const game = Play.create(makeId(), this.kind, 0, 0, 'local', 13, Date.now());
    const s = game.position;
    const cells = points.split(' ').map(Play.cell);
    cells.forEach((i, t) => {
      s.board[i] = (t % 2) + 1;
      if (this.kind === 'tide') s.order[t % 2].push(i);
    });
    s.n = ['join', 'sync'].includes(this.kind) ? cells.length / 2 : cells.length;
    game.seatNames = this.app.names.slice();
    this.example = {
      name,
      game,
      index,
      tip,
      lesson,
      steps: steps.map((points) => points.split(' ').map(Play.cell)),
    };
    this.open();
  }
  get exampleStep() {
    if (!this.example) return null;
    const { game, steps } = this.example,
      s = game.position;
    const index = game.kind === 'sync' && game.seq === 2 ? 1 : game.seq;
    if (game.ended || s.stage === 'pass' || s.stage === 'reveal') return null;
    const next = steps[index];
    return next && next.every((i) => Play.allowed(s, i)) ? next : null;
  }
  follow() {
    const step = this.exampleStep;
    if (!step) return this.startExample(this.example.index);
    this.clear();
    this.selection = step.slice();
    this.app.redraw();
  }
  get exampleLesson() {
    if (!this.example || this.selection.length) return '';
    const { game, steps, lesson } = this.example,
      s = game.position;
    const end = steps[steps.length - 1][0];
    if (game.seq !== (game.kind === 'sync' ? 3 : steps.length) || !s.last) return '';
    if (game.kind === 'sync' && (s.last.black !== steps[0][0] || s.last.white !== end)) return '';
    if (game.kind === 'offer' && s.last.skipped !== steps[0].find((i) => i !== end)) return '';
    return s.last.at.includes(end) ? lesson : '';
  }
  canPick() {
    const s = this.session;
    return !!s && Play.canChoose(s, this.app.room.seat) && (!this.remote || !this.app.busy);
  }
  select(i, drag = false) {
    const g = this.session;
    if (!g || !this.canPick() || i < 0) return;
    const s = g.position;
    this.note = '';
    if (!Play.allowed(s, i)) {
      if (drag) return;
      this.note =
        s.stage === 'choose'
          ? '只能从两个金圈中挑一个'
          : s.stage === 'row'
            ? '这一行已满，换一行吧'
            : s.stage === 'col' && Play.row(i) !== s.band
              ? '请在第 ' + (s.band + 1) + ' 行落子'
              : s.board[i] === 4
                ? '这里是金心，留给你们共用'
                : Play.outgoing(s) === i
                  ? '旧子下一手才会腾空'
                  : '这里已经有棋子了';
    } else if (Play.needsPair(s)) {
      const idx = this.selection.indexOf(i);
      if (idx >= 0) {
        if (!drag) this.selection.splice(idx, 1);
      } else if (this.selection.length < 2) this.selection.push(i);
      else this.note = '点一下想换掉的候选点，再选新的';
    } else this.selection = [i];
    this.app.redraw();
  }
  clearPick() {
    if (this.remote && this.app.busy) return;
    this.clear();
    this.app.redraw();
  }
  confirmable() {
    if (!this.canPick()) return false;
    const s = this.session.position;
    return ['reveal', 'pass'].includes(s.stage) || this.selection.length === (Play.needsPair(s) ? 2 : 1);
  }
  commit() {
    if (!this.confirmable()) return;
    if (this.remote && this.app.cloudError) return this.app.toast('选点已留好，重连后再确认');
    const g = this.session,
      s = g.position;
    const type = s.stage === 'pass' ? 'pass' : s.stage === 'reveal' ? 'next' : 'pick';
    const [i, j] = this.selection;
    const move = { type, i, j, cue: this.cue };
    if (this.remote) {
      const op = makeId();
      return this.app.act('duetMove', { ...move, game: g.id, seq: g.seq, op });
    }
    try {
      const next = Play.advance(g, move, Date.now());
      if (g.kind !== 'sync') next.past = [...(g.past || []), { s, length: g.frames.length }].slice(-10);
      if (!this.save(next)) return;
      this.clear();
      if (next.position.n !== s.n) this.app.placementFeedback();
      this.app.redraw();
    } catch (error) {
      this.app.toast(message(error, '暂时没能落子，请重新选点'));
    }
  }
  undo() {
    const g = this.session;
    if (!g || g.kind === 'sync') return;
    if (this.remote) return this.app.act('duetUndo', { game: g.id, seq: g.seq });
    if (!g.past || !g.past.length || g.ended) return;
    const past = g.past.slice(),
      prev = past.pop();
    const next = { ...g, position: prev.s, seq: g.seq + 1, past, frames: g.frames.slice(0, prev.length) };
    if (this.save(next)) {
      this.clear();
      this.app.redraw();
    }
  }
  answerUndo(g) {
    const answer = (value) => this.app.act('duetUndo', { game: g.id, seq: g.seq, answer: value });
    this.app.sheet(['可以，退一步', '按现在的棋局继续'], (i) => answer(!i), this.app.partnerName + '想重下这一步');
  }

  get table() {
    const { duet } = this.app.room;
    return duet && (!duet.ended || duet.ready.some(Boolean)) ? duet : null;
  }
  get remoteNotice() {
    if (!this.remote || this.table) return '';
    const app = this.app,
      room = app.room;
    if (app.cloudError) return '网络不稳，先重新连接棋室';
    if (room.access === 'loading') return '正在连接你们的棋室';
    if (room.access !== 'waiting' && room.access !== 'locked' && !(room.playVersion >= 1))
      return '异地玩法待更新，普通对弈可用';
    return '';
  }
  primaryLabel() {
    if (!this.remote) {
      const old = this.slot();
      return old && !old.ended
        ? '接着上次的下'
        : this.scope === 'solo'
          ? '开始练习'
          : this.kind === 'bridge'
            ? '一起搭桥'
            : '同屏开局';
    }
    const { room } = this.app;
    if (this.remoteNotice) return this.app.cloudError ? '重新连接' : '重新检查';
    if (room.access !== 'bound') return room.access === 'waiting' ? '查看配对申请' : '邀请另一半';
    if (this.table) return '回到' + description(this.table.kind, this.table.level);
    if (room.game || room.offer || (room.nextRound && room.nextRound.ready.some(Boolean))) return '回棋室查看约棋';
    return '邀请' + this.app.partnerName + '一起玩';
  }
  start() {
    if (!this.remote) return this.startLocal();
    if (this.remoteNotice) return this.app.refresh();
    const app = this.app,
      room = app.room;
    if (room.access !== 'bound') {
      app.pairIntent = { kind: this.kind, level: this.level };
      app.openPair('playDetail');
      return;
    }
    if (this.table) return this.resume();
    if (room.offer || room.game || (room.nextRound && room.nextRound.ready.some(Boolean))) {
      app.go('home');
      return;
    }
    const visit = app.foregroundVisit,
      nav = app.navigationVersion;
    const { kind, level } = this;
    return app.act('duetInvite', { kind, level }, (result) => {
      if (app.cloudError || !app.visible || app.foregroundVisit !== visit || nav !== app.navigationVersion) return;
      if (!this.remote || this.kind !== kind || this.level !== level || room.roomId !== app.room.roomId) return;
      // TA can accept before the invite response reaches us. The newer sync
      // then confirms the invite and already contains the board.
      const g = app.room.duet;
      if (
        g &&
        g.offerId &&
        g.black === app.room.seat &&
        g.kind === kind &&
        g.level === level &&
        ((result.duet && result.duet.id === g.id) || (result.offer && result.offer.id === g.offerId))
      ) {
        return this.resume();
      }
      app.go('home');
      const offer = app.room.offer;
      if (
        offer &&
        result.offer &&
        offer.id === result.offer.id &&
        offer.by === app.room.seat &&
        offer.kind === kind &&
        offer.level === level
      ) {
        app.waitingFor = offer.id;
        if (!app.isPartnerHere()) this.shareOffer(offer);
      }
    });
  }
  shareOffer(offer) {
    const card = this.app.offerCard(offer);
    this.app.share(card.title, card.query);
  }
  accept(offer) {
    const a = this.app,
      visit = a.foregroundVisit,
      nav = a.navigationVersion;
    const agree = () =>
      a.act('duetAccept', { offer: offer.id }, () => {
        if (
          a.visible &&
          a.foregroundVisit === visit &&
          nav === a.navigationVersion &&
          a.room.duet &&
          a.room.duet.offerId === offer.id
        )
          this.resume();
      });
    if (a.page === 'game' || a.page === 'duet') {
      a.modal(
        '一起玩' + description(offer.kind, offer.level) + '？',
        a.page === 'game' ? a.practiceNotice() : '这盘会留在本机。',
        agree,
        '去赴约'
      );
    } else return agree();
  }
  resume() {
    const g = this.app.room.duet;
    if (!g) {
      this.app.toast('这份邀约已经结束啦');
      return;
    }
    this.scope = 'remote';
    this.example = null;
    this.kind = g.kind;
    this.level = g.level;
    this.app.waitingFor = null;
    this.open();
    this.readResult(g);
  }
  readResult(g) {
    const a = this.app;
    if (!g.ended || !a.visible || a.storage.reviewedDuet === g.id || this.reviewed === g.id) return;
    this.reviewed = g.id;
    try {
      a.saveStorage({ ...a.storage, reviewedDuet: g.id });
    } catch (_) {
      /* The same result can still be opened from the diary. */
    }
  }
  homeInfo() {
    const app = this.app,
      { seat, offer } = app.room;
    if (offer && offer.kind && app.dismissing !== offer.id) {
      const detail = description(offer.kind, offer.level) + ' · 不限时';
      if (offer.by === seat)
        return {
          invitation: true,
          title: '等' + app.partnerName + '来赴约',
          detail,
          more: () => app.invitationOptions(offer.id),
        };
      return {
        title: app.partnerName + '想和你一起玩',
        detail,
        label: '一起玩',
        action: () => this.accept(offer),
        secondary: ['晚点玩', () => app.dismissOffer(offer)],
      };
    }
    const g = this.table;
    const ended = app.room.duet;
    if (
      !g &&
      !app.room.game &&
      !offer &&
      ended &&
      ended.ended &&
      this.reviewed !== ended.id &&
      app.storage.reviewedDuet !== ended.id
    ) {
      return {
        title: Play.outcome(ended, app.names),
        detail: description(ended.kind, ended.level) + ' · 已存入回忆',
        label: '查看结果',
        action: () => this.resume(),
        secondary: [
          '稍后再看',
          () => {
            this.readResult(ended);
            app.redraw();
          },
        ],
      };
    }
    if (!g) return null;
    let title = Play.canChoose(g, seat) ? '轮到你啦' : '等' + app.partnerName + '接着下';
    if (g.kind === 'sync') title = g.locked[seat] ? '你已选好，等 TA' : '你们的默契时刻';
    if (g.ended) title = g.ready[seat] ? '等 TA 再来一局' : app.partnerName + '还想再玩一局';
    return {
      title,
      detail: description(g.kind, g.level) + ' · 不限时',
      label: g.ended ? '查看结果' : '接着玩',
      action: () => this.resume(),
      more: () => this.tableMenu(g),
    };
  }
  respond(prev, room) {
    const app = this.app,
      g = room.duet,
      old = prev.duet;
    const inside = this.boardActive && this.remote;
    if (inside && old && (!g || g.id !== old.id)) {
      if (g && g.previous === old.id) {
        this.resume();
      } else {
        app.go('home');
        app.toast('这局先到这里，下次再约吧');
      }
      return;
    }
    if (!g) return;
    if (inside) this.readResult(g);
    if (inside && old && (old.seq !== g.seq || old.locked[room.seat] !== g.locked[room.seat])) {
      if (old.position.n < g.position.n) app.placementFeedback();
      this.clear();
      app.touch = null;
      if (app.menu && old.seq !== g.seq) app.menu = null;
    }
    if (
      app.visible &&
      app.page === 'home' &&
      app.waitingFor &&
      (g.offerId === app.waitingFor || g.previous === app.waitingFor)
    ) {
      this.resume();
    } else if (
      prev.offer &&
      g.offerId === prev.offer.id &&
      prev.offer.by === prev.seat &&
      !inside &&
      app.visible
    ) {
      app.toast(app.partnerName + '来赴约了');
    }
  }
  setReady(g, ready) {
    const app = this.app;
    if (app.busy || !g || g.id !== (app.room.duet && app.room.duet.id)) return false;
    app.waitingFor = ready ? g.id : null;
    return app.act('duetAgain', { game: g.id, ready });
  }
  again() {
    const g = this.session,
      app = this.app;
    if (this.example) return this.startExample(this.example.index);
    if (this.remote) {
      if (!g.ready[app.room.seat]) return this.setReady(g, true);
      return;
    }
    if (g.position.result.why === 'bridge') {
      this.level = (this.level + 1) % Play.bridges.length;
      if (!this.level) this.detail('bridge', 0);
      else this.startLocal();
    } else this.startLocal(true);
  }
  leave(g) {
    const current = this.app.stillHere();
    return this.app.act('duetLeave', { game: g.id, seq: g.seq }, () => {
      if (current() && this.boardActive) this.app.go('home');
    });
  }
  tableMenu(g) {
    const a = this.app;
    const choices = ['发到微信，提醒 TA', '今天先到这'];
    a.sheet(
      choices,
      (idx) => {
        if (idx === 0) a.share('留了一盘' + description(g.kind, g.level) + '，等你有空', 'duet=' + g.id);
        else if (g.ended) this.leave(g);
        else a.modal('结束这局？', '两人都会离开这盘棋，未下完的棋不会记入回忆。', () => this.leave(g), '结束');
      },
      description(g.kind, g.level)
    );
  }
  menu() {
    const app = this.app,
      g = this.session;
    if (!g) return;
    const items = [['看看玩法', () => this.showRules()]];
    if (this.kind === 'bridge') items.push(['看一句提示', () => this.hint()]);
    if (this.kind !== 'sync' && !g.ended && g.seq > 0) {
      if (this.remote && g.undoBy === 1 - app.room.seat) items.push(['回应悔棋', () => this.answerUndo(g)]);
      else if (this.remote && g.canUndo && g.undoBy == null) items.push(['和 TA 商量退一步', () => this.undo()]);
      else if (!this.remote && g.past && g.past.length) items.push(['退一步', () => this.undo()]);
    }
    if (this.remote) {
      items.push(['微信提醒另一半', () => app.share('这盘' + this.title + '还在等你', 'duet=' + g.id)]);
      items.push([
        '今天先到这',
        () =>
          g.ended
            ? this.leave(g)
            : app.modal(
                '结束这局？',
                '你们都会离开棋盘。这局还没下完，不会留下记录。',
                () => this.leave(g),
                '结束'
              ),
      ]);
    } else if (this.example) items.push(['从示例开头试', () => this.startExample(this.example.index)]);
    else if (!g.ended) items.push(['重新开局', () => this.restart()]);
    if (!this.example) items.push(['回到棋室', () => app.go('home')]);
    app.sheet(
      items.map((i) => i[0]),
      (i) => items[i][1](),
      this.title
    );
  }
  async memories(back = 'archive') {
    const a = this.app,
      ns = this.namespace;
    this.memoryBack = back;
    this.diary = (a.storage.playDiary || [])
      .filter((g) => g.namespace === ns || g.namespace === 'device')
      .map((g) => ({ ...Play.summary(g), personal: g.namespace === 'device' && ns !== 'device' }));
    this.error = '';
    this.loading = false;
    a.go('memories');
    if (a.room.access !== 'bound') return;
    if (!(a.room.playVersion >= 1)) {
      this.error = '异地回忆待更新 · 重新检查';
      a.redraw();
      return;
    }
    this.loading = true;
    const nav = a.navigationVersion;
    try {
      const data = await a.request('duetHistory', {});
      if (a.navigationVersion !== nav || ns !== this.namespace) return;
      this.diary = [...this.diary, ...data.items].sort((x, y) => y.ended - x.ended);
    } catch (error) {
      if (a.navigationVersion === nav) this.error = '没连上棋室，点这里重试';
    } finally {
      if (a.navigationVersion === nav) {
        this.loading = false;
        a.redraw();
      }
    }
  }
  async openMemory(item, back) {
    const a = this.app,
      nav = a.navigationVersion,
      ns = this.namespace;
    const round = a.room.duet;
    if (round && round.ended && round.ready[a.room.seat]) {
      if (
        !(await this.setReady(round, false)) ||
        nav !== a.navigationVersion ||
        !a.room.duet ||
        round.id !== a.room.duet.id
      )
        return;
    }
    try {
      const game =
        item.scope === 'remote'
          ? (await a.request('duetRecord', { id: item.id })).record
          : (a.storage.playDiary || []).find(
              (row) => (row.namespace === ns || row.namespace === 'device') && row.id === item.id
            );
      if (nav !== a.navigationVersion || this.namespace !== ns) return;
      if (!game || !game.frames) throw Error('这盘回忆暂时打不开');
      this.memory = game;
      this.replayBack = back;
      this.index = game.frames.length;
      a.go('memory');
    } catch (error) {
      if (nav === a.navigationVersion) a.toast(message(error, '这盘回忆暂时打不开'));
    }
  }
}

module.exports = { Together, titles, description, details, examples };
