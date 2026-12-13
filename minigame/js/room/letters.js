'use strict';
const R = require('./letter-rules');
const { message } = require('./room-connection');
const { loc } = require('./together-rules');
const help = {
  draw: '用七颗棋画一件你们经历过的事，悄悄写下答案。TA 只问一个问题，你回答“是”或“不是”。等 TA 写下猜测，你们就能一起拆信。',
  note: '给自己的棋挑两个空点，给每个点各写一句想法。TA 只能看见两个位置，替你留下一颗后才能读到两句话。现在换 TA 出题。先连五就赢。',
  save: '从一盘旧棋里找一处只差一手的四连。换个颜色，一位找成五的位置，另一位找能挡住的位置。两边各选一次，都找到就救场成功。',
  tomorrow:
    '藏起一盘棋的最后一手。你们各猜一次，再一起看原局。发起人可以选一个猜点继续走三手，提前连五也会结束。原局原样保留。',
};
const prompts = {
  write: ['你画的是哪一天？', '写下答案，等 TA 猜完再揭晓'],
  ask: ['只问一个问题', '比如，是我们第一次旅行吗？'],
  guess: ['想起哪一天了？', '写下你的猜测，一起拆信'],
};
const mailOrder = ['draw', 'note', 'save', 'tomorrow'];
const coordinate = (g, i) => (g.size === 9 ? loc(i) : 'ABCDEFGHIJKLMNO'[i % 15] + (Math.floor(i / 15) + 1));
const statusKey = (m) => (m ? m.id + '/' + m.change : '');
const localId = () => 'mail-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e6);
const scopeKey = (a) => a.together.namespace;
class Letters {
  constructor(app) {
    this.app = app;
    this.local = true;
    this.kind = 'draw';
    this.reading = 0;
    this.reset();
  }
  clear() {
    this.selected = [];
    this.texts = [];
    this.answer = null;
    this.note = '';
  }
  reset() {
    this.drafts = {};
    this.reading++;
    this.g = null;
    this.records = [];
    this.archive = [];
    this.fetchTarget = null;
    this.readKey = null;
    this.reviewing = false;
    this.sending = false;
    this.loading = false;
    this.clear();
  }
  get conflict() {
    const m = this.current;
    return !this.local && this.fresh && m && !m.ended && !this.sending ? m : null;
  }
  draft(kind) {
    if (this.local) return null;
    const draft = this.drafts[kind];
    return draft && draft.roomId === this.app.room.roomId ? draft : null;
  }
  keepDraft() {
    const g = this.g;
    if (!g || this.local || !this.fresh || this.sending || this.app.room.access !== 'bound') return false;
    if (!this.texts.length && !this.selected.length) return false;
    this.drafts[g.kind] = {
      roomId: this.app.room.roomId, selected: this.selected.slice(), texts: this.texts.slice(),
    };
    return true;
  }
  readFirst() {
    const a = this.app,
      m = this.conflict,
      g = this.g;
    if (!m || !g) return;
    const read = () => {
      if (this.g !== g || a.page !== 'letter' || !this.conflict || this.conflict.id !== m.id) return;
      this.keepDraft();
      this.open(m);
    };
    if (!this.texts.length && !this.selected.length) return read();
    a.modal(
      'TA 也给你写了信',
      '先读 TA 的来信。你的草稿留在这次打开的小游戏里，读完后可以接着写。',
      read,
      '先看信'
    );
  }
  get contents() {
    const boxes = this.app.storage.boxes || {},
      ns = scopeKey(this.app);
    const scoped = boxes[ns] || {};
    if (ns === 'device' || !boxes.device) return scoped;
    // The handset can still open its own pre-pair games. Never copy those
    // letters into the couple's room or a later partner's mailbox.
    const device = boxes.device;
    const current = [scoped.current, device.current]
      .filter(Boolean)
      .sort((a, b) => Number(!!a.ended) - Number(!!b.ended) || b.updated - a.updated)[0];
    const past = [...(scoped.past || []), ...(device.past || [])].sort((a, b) => b.ended - a.ended).slice(0, 12);
    return { current, past };
  }
  rememberSeats(g) {
    if (this.local) {
      g.namespace = scopeKey(this.app);
      g.seatNames = this.app.names.slice();
    }
    return g;
  }
  get names() {
    return (this.local && this.g && this.g.seatNames) || this.app.names;
  }
  get current() {
    return this.local ? this.contents.current : this.app.room.mail;
  }
  get homeMail() {
    const m = this.app.room.mail;
    if (!m || this.seen === statusKey(m) || this.app.storage.lastLetter === statusKey(m)) return null;
    return m;
  }
  get seat() {
    const g = this.g;
    if (!this.local) return this.app.room.seat;
    if (!g) return 0;
    if (g.stage === 'blind') return g.locked[g.by] ? 1 - g.by : g.by;
    return g.turn >= 0 ? g.turn : g.by;
  }
  get mine() {
    return R.canChoose(this.g, this.seat);
  }
  get count() {
    const g = this.g;
    if (!g) return 0;
    if (g.stage === 'write') return g.kind === 'draw' ? 7 : g.moves.length === 80 ? 1 : 2;
    return ['blind', 'choose', 'continue'].includes(g.stage) ? 1 : 0;
  }
  get busy() {
    return this.loading || (!this.local && !!this.app.busy);
  }
  get needsUpdate() {
    return !this.local && this.app.room.access === 'bound' && !(this.app.room.letterVersion >= 1);
  }
  get disconnected() {
    return !this.local && !!this.app.cloudError;
  }
  get title() {
    return R.info(this.kind).name;
  }
  box(local, back = 'plays') {
    this.local = local === undefined ? this.app.room.access !== 'bound' : local;
    this.back = back;
    this.g = null;
    this.error = '';
    this.loading = false;
    this.reading++;
    this.app.scroll.mailbox = 0;
    this.app.go('mailbox');
  }
  detail(kind) {
    this.kind = kind;
    this.app.scroll.post = 0;
    this.app.go('post');
  }
  info() {
    this.app.wx.showModal({
      title: this.title,
      content:
        help[this.kind] +
        (this.local
          ? '\n换人时把手机交给对方，等对方接好再继续。'
          : '\n不用同时在线。发出后，另一半能在棋室收信。'),
      showCancel: false,
    });
  }
  start() {
    const a = this.app,
      m = this.current;
    if (!this.local && a.room.access !== 'bound') {
      a.openPair('post');
      return;
    }
    if (this.needsUpdate) return a.refresh();
    if (m && !m.ended) return this.open(m);
    if (R.info(this.kind).fromRecord) return this.pickRecords();
    const g = R.create(localId(), this.kind, this.local ? 0 : a.room.seat, null, Date.now());
    this.from = 'mailbox';
    this.reviewing = false;
    this.edit(this.rememberSeats(g), true);
    const draft = this.draft(g.kind);
    if (draft) {
      this.selected = draft.selected;
      this.texts = draft.texts;
      delete this.drafts[g.kind];
      a.redraw();
    }
  }
  edit(g, fresh = false, cover = false) {
    const a = this.app;
    this.clear();
    this.kind = g.kind;
    this.g = g;
    this.loading = false;
    this.error = '';
    this.fresh = fresh;
    this.cover = cover;
    a.touch = null;
    a.pressed = null;
    a.menu = null;
    if (a.page !== 'letter') a.go('letter');
    this.markSeen(g);
    a.redraw();
  }
  markSeen(g) {
    const a = this.app;
    if (this.local || !a.visible || !g || statusKey(a.room.mail) !== statusKey(g) || this.seen === statusKey(g))
      return;
    this.seen = statusKey(g);
    try {
      a.saveStorage({ ...a.storage, lastLetter: this.seen });
    } catch (_) {}
  }
  async open(m, remote = false) {
    if (!m) return;
    const a = this.app;
    if (remote) {
      this.local = false;
      this.back = 'home';
    }
    const card = this.current;
    this.reviewing = !!(m.ended && (!card || card.id !== m.id));
    this.from = a.page === 'postArchive' ? 'postArchive' : 'mailbox';
    if (this.local) {
      const g = card && card.id === m.id ? card : (this.contents.past || []).find((item) => item.id === m.id);
      if (!g) return a.toast('这封信暂时打不开');
      this.edit(g, false, !g.ended);
    } else {
      this.kind = m.kind;
      this.g = null;
      this.loading = true;
      this.error = '';
      this.fresh = false;
      this.cover = false;
      this.clear();
      a.go('letter');
      await this.fetch(m);
    }
  }
  async fetch(m) {
    const a = this.app;
    if (!m || this.local) return;
    const key = statusKey(m),
      nav = a.navigationVersion,
      scope = scopeKey(a);
    if (this.loading && this.readKey === key && this.readNav === nav) return;
    const read = ++this.reading;
    this.readKey = key;
    this.readNav = nav;
    this.error = '';
    this.loading = true;
    this.fetchTarget = m;
    a.redraw();
    try {
      const response = await a.request('letterOpen', { id: m.id });
      if (read !== this.reading || a.navigationVersion !== nav || scope !== scopeKey(a)) return;
      const g = response.letter;
      if (!g || g.id !== m.id || g.change < m.change) throw Error('来信还在路上，请再试一次');
      if (
        this.g &&
        g.id === this.g.id &&
        this.g.stage === 'blind' &&
        g.stage === 'blind' &&
        this.g.seq === g.seq &&
        !g.locked[a.room.seat]
      ) {
        this.g = g;
        this.loading = false;
        this.markSeen(g);
        a.redraw();
        return;
      }
      const reveal = this.g && this.g.stage === 'choose' && g.kind === 'note' && this.mine;
      this.edit(g);
      if (reveal && a.visible && g.pages.length) this.readPage(g.pages.length - 1);
    } catch (e) {
      if (read !== this.reading || nav !== a.navigationVersion) return;
      this.error = message(e, '暂时没收到信，请重试');
      this.loading = false;
      a.redraw();
    }
  }
  respond(prev, room) {
    const a = this.app;
    if (prev.roomId && room.roomId !== prev.roomId && prev.access === 'bound') this.reset();
    if (!a.visible || this.local || a.page !== 'letter' || this.reviewing) return;
    const m = room.mail;
    if (this.fresh) {
      if (m && !m.ended && this.sending && m.by === room.seat && m.kind === this.kind) {
        this.fresh = false;
        this.g = null;
        this.fetch(m);
      }
      return;
    }
    const current = this.g || this.fetchTarget;
    if (!current) return;
    if (!m || m.id !== current.id) {
      if (current.ended) {
        this.reviewing = true;
        return;
      }
      this.box(false, this.back);
      a.toast('这封信已收起');
      return;
    }
    if (!this.error && (!this.g || m.change > this.g.change)) this.fetch(m);
    else if (this.g) this.markSeen(this.g);
  }
  saveLocal(g) {
    const a = this.app,
      source = g || this.g;
    const key = (source && source.namespace) || scopeKey(a),
      box = (a.storage.boxes || {})[key] || {};
    const past =
      g && g.ended ? [g, ...(box.past || []).filter((item) => item.id !== g.id)].slice(0, 12) : box.past || [];
    try {
      a.saveStorage({ ...a.storage, boxes: { ...a.storage.boxes, [key]: { current: g, past } } });
      return true;
    } catch (e) {
      a.toast('本机空间不足，进度未保存');
      return false;
    }
  }
  choose(i) {
    const g = this.g;
    if (!g || !this.mine || this.busy || this.cover || !this.count || i < 0) return;
    this.note = '';
    if (!R.available(g, i)) this.note = '这里已经有棋了，换个空点吧';
    else if (g.stage === 'choose' && !g.options.includes(i)) this.note = '请在金圈里挑一个';
    else if (this.count === 1) this.selected = [i];
    else if (this.selected.includes(i)) {
      this.selected = this.selected.filter((x) => x !== i);
      this.texts = [];
    } else if (this.selected.length < this.count) this.selected.push(i);
    else this.note = '先点一下想换掉的位置，再选新的';
    this.app.redraw();
  }
  editText() {
    const g = this.g;
    if (!g || !this.mine || this.busy) return;
    if (g.kind !== 'note' || this.texts.length < 2) return this.input();
    this.app.sheet(
      this.selected.map((i) => '修改 ' + coordinate(g, i) + ' 的话'),
      (n) => {
        if (this.g === g && this.mine) this.input(n);
      },
      '想改哪一句？'
    );
  }
  get preview() {
    if (this.kind !== 'note') return this.texts;
    return this.texts.map((text, n) => coordinate(this.g, this.selected[n]) + '　' + text);
  }
  input(n = 0) {
    const a = this.app,
      g = this.g,
      nav = a.navigationVersion;
    const note = g.kind === 'note';
    const [title, placeholderText] = note
      ? ['给 ' + coordinate(g, this.selected[n]) + ' 留一句话', '想让 TA 选这里吗？']
      : prompts[g.stage];
    a.wx.showModal({
      title,
      placeholderText: placeholderText + '（36 字内）',
      editable: true,
      content: this.texts[n] || '',
      confirmText: '写好了',
      success: (res) => {
        if (!res.confirm || a.navigationVersion !== nav || this.g !== g || !this.mine) return;
        try {
          this.texts[n] = R.words(res.content);
        } catch (e) {
          a.toast(message(e, '请再写一次'));
          return;
        }
        if (note && n + 1 < this.count && !this.texts[n + 1]) return this.input(n + 1);
        this.note = '';
        a.redraw();
      },
    });
  }
  get needsText() {
    const g = this.g;
    if (!g || !['write', 'ask', 'guess'].includes(g.stage)) return false;
    return !this.texts[0] || (g.kind === 'note' && this.texts.length < this.count);
  }
  get ready() {
    const g = this.g;
    return (
      g &&
      this.mine &&
      !this.busy &&
      this.selected.length === this.count &&
      (g.stage !== 'answer' || this.answer !== null)
    );
  }
  submit() {
    if (this.disconnected) return this.app.refresh();
    if (!this.ready) return;
    const g = this.g;
    if (this.needsText) return this.input(this.texts.length);
    if (g.stage === 'reveal') return this.branch();
    const cmd =
      g.stage === 'write'
        ? g.kind === 'note'
          ? { points: this.selected, words: this.texts }
          : { points: this.selected, message: this.texts[0] }
        : g.stage === 'ask'
          ? { question: this.texts[0] }
          : g.stage === 'answer'
            ? { answer: this.answer }
            : g.stage === 'guess'
              ? { guess: this.texts[0] }
              : { i: this.selected[0] };
    return this.send(cmd);
  }
  async send(cmd) {
    const a = this.app,
      g = this.g,
      nav = a.navigationVersion;
    if (!g || this.busy || !this.mine || this.cover) return;
    if (this.needsUpdate) return a.refresh();
    if (this.local) {
      try {
        const before = this.seat;
        const next = R.advance(g, before, { ...cmd, seq: g.seq }, Date.now());
        if (this.saveLocal(next)) {
          const give = !next.ended && (next.stage === 'blind' || next.turn !== before);
          this.edit(next, false, give);
          if (g.stage === 'choose' && !give) this.readPage(next.pages.length - 1);
        }
      } catch (e) {
        a.toast(message(e, '来信暂时没保存好，请重试'));
      }
      return;
    }
    const fresh = this.fresh;
    this.sending = true;
    try {
      const data = fresh ? { kind: g.kind, ...cmd } : { id: g.id, seq: g.seq, ...cmd };
      const ok = await a.act(fresh ? 'letterStart' : 'letterSend', data);
      if (a.navigationVersion !== nav || a.page !== 'letter') return;
      if (ok && a.room.mail && this.g === g && !this.loading) {
        this.fresh = false;
        await this.fetch(a.room.mail);
      }
      if (!ok) await a.refresh();
    } finally {
      this.sending = false;
    }
  }
  readPage(n) {
    const a = this.app,
      g = this.g;
    if (!g || !g.pages || !g.pages[n]) return;
    const entry = g.pages[n];
    const content = entry.points
      .map((i, k) => (i === entry.i ? '✓ ' : '') + coordinate(g, i) + '　' + entry.words[k])
      .join('\n\n');
    a.wx.showModal({
      title: '第 ' + (n + 1) + ' 手 · ' + this.names[entry.by] + '的信',
      content,
      showCancel: false,
      confirmText: '读完了',
    });
  }
  readStory() {
    const a = this.app,
      g = this.g;
    if (g.kind === 'note') {
      a.scroll.postPages = 0;
      a.go('postPages');
      return;
    }
    let text;
    if (g.kind === 'draw') {
      text = [
        g.question && '问　' + g.question,
        typeof g.answer === 'boolean' ? '答　' + (g.answer ? '是' : '不是') : '',
        g.guess && '猜的是　' + g.guess,
        g.message && '画的是　' + g.message,
      ]
        .filter(Boolean)
        .join('\n\n');
    } else {
      const names = this.names;
      text = g.guesses.map((i, k) => names[k] + ' 选了 ' + coordinate(g, i)).join('\n');
      text += '\n\n' + (g.kind === 'save' ? '守在 ' : '原来下在 ') + coordinate(g, g.original);
      if (g.kind === 'save') text += g.solved ? '，两人都找到了！' : '，就能堵住四连。';
    }
    a.wx.showModal({ title: this.title, content: text || help[g.kind], showCancel: false });
  }
  branch() {
    const g = this.g;
    const options = g.guesses.map((i, k) => '从' + this.names[k] + '选的 ' + coordinate(g, i) + ' 开始');
    if (g.guesses[0] === g.guesses[1]) options.splice(1, 1);
    options.push('就记下这一刻');
    this.app.sheet(
      options,
      (n) => this.g === g && this.send(n === options.length - 1 ? { finish: true } : { use: n }),
      '再走三手，原局不变'
    );
  }
  share() {
    if (!this.g || this.fresh || this.local) return;
    this.app.share('给你留了一封「' + this.title + '」，有空再回', 'letter=' + this.g.id);
  }
  leave() {
    const a = this.app;
    const go = () => {
      this.reading++;
      this.g = null;
      this.clear();
      a.go(this.from || 'mailbox');
    };
    if (this.selected.length || this.texts.length || this.answer !== null) {
      if (this.conflict) return this.readFirst();
      if (this.keepDraft()) {
        go();
        return a.toast('草稿已暂存，关闭小游戏后清除');
      }
      a.modal('放弃这次修改？', '还没寄出的选点和文字会清空，已寄出的信会保留。', go, '放弃');
    } else go();
  }
  menu() {
    const a = this.app,
      g = this.g;
    const options = [['看看玩法', () => this.info()]];
    if (!this.cover && g) {
      if (g.kind === 'note' && g.pages.length) options.push(['读一读之前的信', () => this.readStory()]);
      if ((g.kind === 'draw' && g.question) || g.guesses) options.push(['看完整对话', () => this.readStory()]);
      if (!this.local && !this.fresh && !g.ended) options.push(['微信提醒另一半', () => this.share()]);
      if (!this.busy && this.texts.length) options.push(['修改文字', () => this.editText()]);
    }
    if (this.fresh && !this.local && !this.busy && (this.texts.length || this.selected.length))
      options.push(['丢弃草稿', () => a.modal('丢弃这封草稿？', '这次的选点和文字会清空。', () => {
        if (this.g !== g || !this.fresh || this.busy) return;
        this.clear();
        this.leave();
      }, '丢弃')]);
    if (!this.fresh && g && !g.ended) options.push(['结束这封信', () => this.close(g)]);
    options.push(['回到信箱', () => this.leave()]);
    a.sheet(
      options.map((pair) => pair[0]),
      (i) => options[i][1](),
      this.title
    );
  }
  close(g) {
    const a = this.app;
    a.modal(
      '确定结束这封信？',
      '这封还没读完的信会从双方信箱中移除，其他棋谱和来信都会保留。',
      async () => {
        if (this.g !== g || a.page !== 'letter') return;
        if (this.local) {
          if (this.saveLocal(null)) this.box(true, this.back);
        } else if (!(await a.act('letterClose', { id: g.id, change: g.change }))) a.refresh();
      },
      '结束'
    );
  }
  async pickRecords(more = false) {
    if (more && this.loading) return;
    const a = this.app;
    if (!more) {
      this.records = [];
      this.offset = 0;
      this.more = false;
      a.scroll.postPick = 0;
      a.go('postPick');
    }
    const nav = a.navigationVersion,
      token = ++this.reading;
    this.error = '';
    this.loading = true;
    a.redraw();
    try {
      let rows;
      if (this.local) {
        rows = Object.values(a.storage.records)
          .filter((row) => row.ended && row.moves.length && (!row.roomId || row.roomId === a.room.roomId))
          .sort((a, b) => b.ended - a.ended)
          .map((row) => ({ ...row, count: row.moves.length }));
      } else {
        const { history } = await a.request('history', { days: 0, mode: 'all', offset: this.offset });
        if (nav !== a.navigationVersion || token !== this.reading) return;
        rows = history.items;
        this.offset += rows.length;
        this.more = history.more;
      }
      this.records = [
        ...new Map(
          [...this.records, ...rows.filter((row) => row.source !== 'practice' && row.count > 0)].map((row) => [
            row.id,
            row,
          ])
        ).values(),
      ];
    } catch (e) {
      if (nav === a.navigationVersion && token === this.reading) this.error = '没连上棋室，点这里再试';
    } finally {
      if (nav === a.navigationVersion && token === this.reading) {
        this.loading = false;
        a.redraw();
      }
    }
  }
  async fromRecord(record, kind) {
    const a = this.app;
    this.local = a.room.access !== 'bound' || !!record.personal || a.storage.pending.includes(record.id);
    this.kind = kind;
    this.back = 'archive';
    if (this.current && !this.current.ended) return this.open(this.current);
    return this.requestOld(record);
  }
  requestOld(row) {
    const a = this.app,
      kind = this.kind,
      nav = a.navigationVersion;
    if (this.needsUpdate) {
      a.toast('异地信箱待更新，配对仍保留');
      return a.refresh();
    }
    const title = this.title;
    const about = this.local ? '两人用这部手机轮流选。' : '邀请另一半各猜一次。';
    a.modal(
      title + '？',
      about + help[kind],
      async () => {
        if (nav !== a.navigationVersion || this.kind !== kind) return;
        this.from = 'mailbox';
        this.reviewing = false;
        if (this.local) {
          try {
            const record = row.example ? R.example() : a.storage.records[row.id] || row;
            const g = R.create(localId(), kind, 0, record, Date.now());
            this.rememberSeats(g);
            if (this.saveLocal(g)) this.edit(g);
          } catch (e) {
            a.toast(message(e, '暂时没能打开这盘棋'));
          }
        } else {
          const ok = await a.act('letterStart', { kind, record: row.id, example: !!row.example });
          if (ok && a.room.mail && a.navigationVersion === nav) this.open(a.room.mail);
        }
      },
      this.local ? '开始' : '发出邀请'
    );
  }
  async history() {
    const a = this.app;
    if (this.needsUpdate) return a.refresh();
    this.archive = [];
    this.error = '';
    this.loading = true;
    a.scroll.postArchive = 0;
    a.go('postArchive');
    const nav = a.navigationVersion;
    try {
      const rows = this.local
        ? (this.contents.past || []).map(R.summary)
        : (await a.request('letterList', {})).items;
      if (a.navigationVersion === nav) this.archive = rows;
    } catch (e) {
      if (nav === a.navigationVersion) this.error = '暂时没读到来信，点这里重试';
    } finally {
      if (nav === a.navigationVersion) {
        this.loading = false;
        a.redraw();
      }
    }
  }
}
module.exports = { Letters, help, mailOrder, coordinate };
