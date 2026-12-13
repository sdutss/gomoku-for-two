'use strict';
const plyName = (n) => '第 ' + n + ' 手';
class PairReplay {
  constructor(app) {
    this.app = app;
  }
  get shared() {
    const a = this.app,
      g = a.record;
    return (
      !!g &&
      g.source !== 'computer' &&
      a.room.access === 'bound' &&
      !g.personal &&
      !a.storage.pending.includes(g.id)
    );
  }
  get revealed() {
    const g = this.app.record;
    return g && g.picks && g.picks.every((n) => Number.isInteger(n));
  }
  get caption() {
    const a = this.app,
      g = a.record;
    const saved = g.saved ? '收藏 ' + g.saved : '';
    const mine = a.room.seat;
    const picks = g.picks || [];
    if (!this.shared) return saved;
    if (this.pending && this.pending.id === g.id && a.busy) {
      const { pick, ply } = this.pending;
      return (pick ? '正在核对选择' : '正在核对收藏') + ' · ' + plyName(ply);
    }
    const reveal =
      this.revealed &&
      (picks[0] === picks[1]
        ? '都选了' + plyName(picks[0])
        : '我 ' + plyName(picks[mine]) + ' · TA ' + plyName(picks[1 - mine]));
    const waiting = picks[mine]
      ? '已选' + plyName(picks[mine]) + ' · 等 TA'
      : g.otherPicked
        ? 'TA 选好了 · 等你选'
        : '';
    return [reveal || waiting, saved].filter(Boolean).join(' · ');
  }
  async update() {
    const a = this.app,
      g = a.record;
    if (a.page !== 'replay' || !this.shared) return;
    const mark = a.room.recordChange;
    if (!mark || mark.id !== g.id || (g.markVersion || 0) >= mark.version || this.loading) return;
    this.loading = true;
    const nav = a.navigationVersion;
    try {
      const next = (await a.request('record', { id: g.id })).record;
      if (nav === a.navigationVersion && a.record === g && next && next.id === g.id && (next.markVersion || 0) >= mark.version) {
        a.record = next;
        a.redraw();
      }
    } catch (_) {
      /* Keep the current replay. The next room sync retries a missed reveal. */
    } finally {
      this.loading = false;
    }
  }
  menu() {
    const a = this.app,
      g = a.record,
      ply = a.ply;
    a.pauseReplay();
    const options = [];
    const ready = ply > (g.startPly || 0);
    const active = (fn) => () => {
      if (!ready) return a.toast('先选一手自己的棋局');
      if (a.record && g.id === a.record.id && a.page === 'replay') return fn();
    };
    if (this.shared && g.source !== 'practice') {
      const own = g.picks[a.room.seat];
      options.push(
        this.revealed
          ? ['看两人的选择', () => this.reveal()]
          : [(own ? '改选' : '默契一手 · ') + plyName(ply), active(() => this.mark('pick', g, ply))]
      );
    }
    if (this.shared) options.push(['共同收藏 · ' + plyName(ply), active(() => this.mark('favorite', g, ply))]);
    if (this.shared) options.push(['从这一手重下', active(() => this.practice(g, ply))]);
    if (g.saved) options.push(['跳到收藏的' + plyName(g.saved), () => a.setPly(g.saved)]);
    if (g.source !== 'practice' && g.source !== 'computer') {
      options.push(['留给明天 · 猜最后一手', () => a.letters.fromRecord(g, 'tomorrow')]);
      options.push(['换边救场 · 守住四连', () => a.letters.fromRecord(g, 'save')]);
    }
    options.push(['回到开局', () => a.setPly(0)]);
    a.sheet(
      options.map((item) => item[0]),
      (index) => options[index][1](),
      ply ? plyName(ply) : '开局'
    );
  }
  reveal() {
    const a = this.app,
      g = a.record;
    if (!this.revealed) return;
    const mine = a.room.seat;
    const rows = [g.picks[mine], g.picks[1 - mine]];
    a.sheet(
      ['我的' + plyName(rows[0]), a.partnerName + '的' + plyName(rows[1])],
      (index) => a.setPly(rows[index]),
      rows[0] === rows[1] ? '原来都喜欢这一手' : '想知道 TA 为什么选它？'
    );
  }
  mark(action, g, ply) {
    const a = this.app,
      nav = a.navigationVersion,
      pick = action === 'pick';
    const title = pick ? '选这一手？' : '收藏这一手？';
    const prompt = pick
      ? '你最喜欢的是' + plyName(ply) + '。两人都选好后，才会揭晓彼此的选择。'
      : '将' +
        plyName(ply) +
        '记在你们的共同棋谱里。' +
        (g.saved ? '会替换之前收藏的' + plyName(g.saved) + '。' : '');
    a.modal(
      title,
      prompt,
      () => {
        if (nav !== a.navigationVersion || !this.shared || a.record.id !== g.id) return;
        if (a.busy) return;
        this.pending = { id:g.id, pick, ply };
        a.act(action, { id: g.id, ply }, (res) => {
          if (nav !== a.navigationVersion || !a.record || a.record.id !== g.id) return;
          if (res.record && (res.record.markVersion || 0) >= (a.record.markVersion || 0)) a.record = res.record;
          const latest = a.record;
          const chosen = pick ? latest.picks && latest.picks[a.room.seat] : latest.saved;
          if (chosen !== ply) return a.toast('这一手还没确认，请核对棋谱后再试');
          if (!pick) a.toast('已收藏' + plyName(ply));
          else a.toast(this.revealed ? '两个人都选好了' : '已选好，等另一半揭晓');
        }).finally(() => { this.pending = null; });
      },
      pick ? '选好了' : '收藏'
    );
  }
  practice(g, ply) {
    const a = this.app,
      nav = a.navigationVersion;
    if (
      a.room.game ||
      a.room.offer ||
      a.together.table ||
      (a.room.nextRound && a.room.nextRound.ready.some(Boolean))
    ) {
      a.toast('先回到棋室处理当前的约棋吧');
      return;
    }
    a.modal(
      '约 TA 从这里重下？',
      '从' + plyName(ply) + '前的棋盘开始，不限时，不改变原谱，也不计入正式胜负。',
      () => {
        if (nav !== a.navigationVersion || !this.shared) return;
        a.act('offer', { mode: 'slow', requireAcceptance: true, origin: { id: g.id, ply } }, (res) => {
          if (nav !== a.navigationVersion || !a.visible) return;
          a.go('home');
          const offer = res.offer;
          if (offer && a.room.offer && a.room.offer.id === offer.id && offer.by === a.room.seat) {
            a.waitingFor = offer.id;
            if (!a.isPartnerHere()) {
              const card = a.offerCard(offer);
              a.share(card.title, card.query);
            }
          }
        });
      },
      '约 TA'
    );
  }
}
module.exports = { PairReplay };
