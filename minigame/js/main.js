const DataBus = require('./databus');
const { Renderer } = require('./render');
const scenes = require('./runtime/scenes');
const toast = title => wx.showToast({ title, icon: 'none' });

class Main {
  constructor() {
    this.renderer = new Renderer();
    this.bus = new DataBus();
    this.scene = 'home';
    this.tab = 0;
    this.mode = 0;
    this.sel = -1;
    this.sheet = '';
    this.ready = false;
    this.records = [];
    this.visible = true;
    this.dirty = true;
    this.lastSync = 0;
    this.placedAt = 0;
    this.winAt = 0;
    const options = wx.getStorageSync('five-for-you.options') || {};
    this.sound = options.sound !== false;
    this.vibe = options.vibe !== false;
    this.theme = options.theme === 'wood' ? 'wood' : 'sage';
    this.mode = Number.isInteger(options.mode) && options.mode >= 0 && options.mode < 3 ? options.mode : 0;
    this.audio = wx.createInnerAudioContext();
    this.audio.src = 'audio/stone.wav';
    this.audio.onError(() => {});
    this.renderer.onReady = () => { this.dirty = true; };
    const entry = wx.getLaunchOptionsSync();
    this.invite = entry.query && entry.query.code || '';
    wx.showShareMenu({ withShareTicket: true });
    wx.onShareAppMessage(() => this.shareOptions());
    wx.onTouchStart(e => { this.touchStart = e.touches.length === 1 ? e.touches[0] : null; this.dragged = false; });
    wx.onTouchMove(e => this.drag(e));
    wx.onTouchEnd(e => this.touch(e));
    wx.onTouchCancel(() => { this.touchStart = null; });
    wx.onHide(() => {
      this.visible = false;
      this.sel = -1;
      cancelAnimationFrame(this.animation);
      this.audio.stop();
    });
    wx.onShow(e => {
      if (e.query && e.query.code) this.invite = e.query.code;
      this.visible = true;
      this.dirty = true;
      this.send('sync');
      this.run();
    });
    wx.onWindowResize(() => {
      this.renderer.resize();
      this.sheet = '';
      this.dirty = true;
    });
    this.send('sync');
    this.run();
  }

  run() {
    cancelAnimationFrame(this.animation);
    this.loop();
  }

  loop() {
    if (!this.visible) return;
    const now = Date.now();
    const playing = this.bus.state && this.bus.state.phase === 'play';
    const delay = this.bus.remote ? playing ? 2000 : 4000 : playing ? 500 : 60000;
    if (!this.pending && now - this.lastSync >= delay) this.send('sync');
    const left = this.bus.remaining();
    if (left !== this.clock) { this.clock = left; this.dirty = true; }
    const moving = this.sel >= 0 || now - this.placedAt < 240 || now - this.winAt < 480 ||
      now - this.transitionAt < 220 || this.sheet && now - this.sheetAt < 260;
    if (this.dirty || moving) this.render();
    this.animation = requestAnimationFrame(() => this.loop());
  }

  render() {
    const r = this.renderer;
    const view = this.scene + ':' + this.tab;
    if (!this.sheet && this.previousView && this.previousView !== view) {
      this.transition = wx.createCanvas();
      this.transition.width = r.canvas.width;
      this.transition.height = r.canvas.height;
      this.transition.getContext('2d').drawImage(r.canvas, 0, 0);
      this.transitionAt = Date.now();
    }
    this.previousView = view;
    this.dirty = false;
    if (this.sheet && r.frozen) {
      r.backdrop(); scenes.sheet(this, r); r.end(); return;
    }
    r.begin(!(this.scene === 'home' && this.tab === 0));
    if (this.scene === 'replay' || this.scene === 'board' && this.bus.state && this.bus.state.g) scenes.board(this, r);
    else if (this.tab === 1) scenes.records(this, r);
    else if (this.tab === 2) scenes.us(this, r);
    else scenes.home(this, r);
    r.end();
    const elapsed = Date.now() - this.transitionAt;
    if (this.transition && elapsed < 200) {
      r.ctx.save();r.ctx.globalAlpha = Math.pow(1 - elapsed / 200, 2);
      r.ctx.drawImage(this.transition, 0, 0, r.width, r.height);r.ctx.restore();
    } else this.transition = null;
  }

  async send(k, args = {}, actor) {
    if (this.pending) {
      if (k === 'sync' || this.pendingKind !== 'sync') return false;
      const revision = this.bus.state && this.bus.state.rev;
      try { await this.inflight; } catch (_) { return false; }
      if (k === 'move' && revision !== (this.bus.state && this.bus.state.rev)) {
        toast('棋局已更新，请重新选择落点');
        return false;
      }
      return this.send(k, args, actor);
    }
    this.pendingKind = k;
    this.pending = true;
    this.dirty = true;
    const old = this.bus.state;
    const oldRev = old && old.rev;
    const oldLast = old && old.g && old.g.last;
    const started = Date.now();
    try {
      this.inflight = this.bus.call(k, args, actor);
      const result = await this.inflight;
      if (result.now) this.bus.offset = result.now - (started + Date.now()) / 2;
      this.error = '';
      this.ready = true;
      const state = this.bus.state;
      if (!result.locked && !result.waiting && state) {
        if (state.rev !== oldRev) this.sel = -1;
        const last = state.g && state.g.last;
        if (last != null && last >= 0 && (last !== oldLast || old && old.g && state.g.id !== old.g.id)) {
          this.placedAt = Date.now();
          if (this.sound) { this.audio.stop(); this.audio.play(); }
          if (this.vibe && wx.vibrateShort) wx.vibrateShort({ type: 'light' });
        }
        if (state.phase === 'play' && (!old || old.phase !== 'play' || old.g.id !== state.g.id)) this.scene = 'board';
        if (state.phase === 'over' && old && old.phase === 'play') {
          this.winAt = Date.now();
          this.sheet = '';
          this.scene = 'board';
        }
        if (['offer', 'next', 'idle'].includes(state.phase) && old && state.phase !== old.phase) {
          this.sheet = ''; this.scene = 'home'; this.tab = 0;
        }
      }
      return true;
    } catch (error) {
      this.error = error.message || error.errMsg || '连接失败，请重试';
      if (k !== 'sync') toast(this.error);
      return false;
    } finally {
      this.pending = false;
      this.inflight = null;
      this.lastSync = Date.now();
      this.dirty = true;
    }
  }

  get busy() { return this.pending && this.pendingKind !== 'sync'; }

  touch(event) {
    const end = event.changedTouches[0], start = this.touchStart;
    this.touchStart = null;
    if (!start || !end || this.dragged || Math.hypot(end.clientX - start.clientX, end.clientY - start.clientY) > 12) return;
    const point = this.renderer.touch(end);
    const hit = this.renderer.buttons.slice().reverse().find(b => point.x >= b.x && point.x <= b.x + b.w && point.y >= b.y && point.y <= b.y + b.h);
    if (hit) { hit.action(); return; }
    if (this.sheet) {
      if (point.y < 700 - this.sheetHeight) this.closeSheet();
      return;
    }
    if (this.scene !== 'board' || !this.boardRect) return;
    const s = this.bus.state;
    if (!s || s.phase !== 'play' || this.busy || s.g.request) return;
    if (this.bus.remote && s.g.turn !== this.bus.player) return;
    const b = this.boardRect;
    const col = Math.round((point.x - b.x) / b.step), row = Math.round((point.y - b.y) / b.step);
    if (col < 0 || col > 14 || row < 0 || row > 14) return;
    const i = row * 15 + col;
    if (s.g.b[i]) { this.sel = -1; this.dirty = true; return; }
    if (this.sel === i) {
      this.sel = -1;
      this.send('move', { i });
    } else { this.sel = i; this.dirty = true; }
  }

  drag(event) {
    const state = this.bus.state;
    if (!this.touchStart || this.sel < 0 || this.busy || this.sheet || this.scene !== 'board' ||
      !state || state.phase !== 'play' || state.g.request || this.bus.remote && state.g.turn !== this.bus.player) return;
    const point = event.touches[0];
    if (!point || Math.hypot(point.clientX - this.touchStart.clientX, point.clientY - this.touchStart.clientY) < 8) return;
    this.dragged = true;
    const p = this.renderer.touch(point), b = this.boardRect;
    const col = Math.round((p.x - b.x) / b.step), row = Math.round((p.y - b.y) / b.step);
    if (col < 0 || col > 14 || row < 0 || row > 14 || state.g.b[row * 15 + col]) return;
    this.sel = row * 15 + col;
    this.dirty = true;
  }

  async switchMode(remote) {
    if (this.pending || this.recordsLoading || this.bus.remote === remote) return;
    this.bus.remote = remote;
    this.bus.state = null;
    this.bus.meta = {};
    this.ready = false;
    this.sel = -1;
    this.records = [];
    await this.send('sync');
  }

  async start() {
    if (this.busy || !this.ready) return;
    const s = this.bus.state;
    if (!s || this.bus.meta.locked || this.bus.meta.waiting) return this.join();
    if (!this.bus.bound) return this.pair();
    if (s.phase === 'play') { this.scene = 'board'; this.dirty = true; return; }
    const mode = scenes.modes[this.mode];
    const args = { first: 2, sec: mode.sec, target: mode.target };
    if (!this.bus.remote) return this.send('startLocal', args);
    if (['offer', 'next'].includes(s.phase)) {
      if (s.series.by === this.bus.player) return toast('邀约已发出，等对方接受');
      return this.send(s.phase === 'offer' ? 'accept' : 'next');
    }
    return this.send(s.phase === 'over' && !s.series.done ? 'next' : 'offer', args);
  }

  openSheet(name) {
    this.sel = -1;
    this.render();
    this.renderer.freeze();
    this.sheet = name;
    this.sheetHeight = name === 'request' ? 280 : 370;
    this.sheetAt = Date.now();
    this.dirty = true;
  }

  closeSheet() { this.sheet = ''; this.renderer.frozen = null; this.dirty = true; }

  async pair() {
    if (!this.bus.remote) return toast('切换到异地对弈后可绑定');
    if (this.bus.meta.locked || this.bus.meta.waiting) return this.join();
    if (!this.bus.bound && !this.bus.meta.code && !await this.send('invite')) return;
    this.openSheet('pair');
  }

  join() {
    if (this.bus.meta.waiting) return toast('申请已发出，请让另一半在双人绑定中确认');
    wx.showModal({ title: '加入另一半的棋室', editable: true,
      content: this.invite, placeholderText: '粘贴另一半发来的邀请码',
      success: async result => {
        if (!result.confirm || !result.content || this.pending) return;
        this.invite = result.content.trim();
        await this.send('join', { code: this.invite, name: '' });
        this.dirty = true;
      }
    });
  }

  async approve(ok) {
    const apply = this.bus.meta.apply;
    if (!apply) return;
    if (await this.send('approve', { pin: apply.pin, ok })) this.closeSheet();
  }

  shareOptions() {
    const code = this.bus.meta.code || '';
    return { title: '来五子有你，一起下一盘', query: code ? 'code=' + encodeURIComponent(code) : '' };
  }

  share() { wx.shareAppMessage(this.shareOptions()); }

  showInviteCode(code = this.bus.meta.code) {
    if (!code) return toast('邀请码已过期，请重新生成邀请');
    wx.showModal({
      title: '长按邀请码复制',
      editable: true,
      content: code,
      showCancel: false,
      confirmText: '完成'
    });
  }

  copyInvite() {
    const code = this.bus.meta.code;
    if (!code) return toast('邀请码已过期，请重新生成邀请');
    if (this.copying) return;
    this.copying = true;
    this.copyCode = code;
    this.copyStatus = 'pending';
    this.dirty = true;
    let finished = false;
    const finish = status => {
      if (finished) return false;
      finished = true;
      clearTimeout(timer);
      this.copying = false;
      this.copyStatus = status;
      this.dirty = true;
      return true;
    };
    const timer = setTimeout(() => {
      if (finish('unknown')) toast('未收到复制结果，请点邀请码查看');
    }, 8000);
    const fail = error => {
      if (!finish('failed')) return;
      console.warn('邀请码复制失败', error && error.errMsg || String(error));
      wx.showModal({
        title: '复制未完成',
        content: (error && error.errMsg || '剪贴板接口调用失败') + '\n点击查看，可长按邀请码手动复制。',
        confirmText: '查看',
        cancelText: '关闭',
        success: result => { if (result.confirm) this.showInviteCode(code); }
      });
    };
    try {
      // Keep the write inside the tap callback, before any asynchronous work.
      wx.setClipboardData({
        data: code,
        success: () => {
          if (finish('success')) toast('邀请码已复制，可粘贴发给另一半');
        },
        fail
      });
    } catch (error) { fail(error); }
  }

  async request(type) {
    if (this.busy) return;
    const g = this.bus.state.g;
    this.closeSheet();
    if (g.request) return this.openSheet('request');
    let actor;
    if (!this.bus.remote && type === '悔棋' && g.stack.length) actor = g.stack[g.stack.length - 1].p;
    if (await this.send('request', { type }, actor)) this.openSheet('request');
  }

  async answer(k, ok) {
    if (this.busy) return;
    const g = this.bus.state.g;
    const actor = !this.bus.remote && g.request ? 1 - g.request.p : undefined;
    if (await this.send(k, { ok: !!ok }, actor)) this.closeSheet();
  }

  resign() {
    this.closeSheet();
    wx.showModal({ title: '确认认输？', content: '本局将结束，棋谱会保存。',
      success: result => { if (result.confirm) this.send('resign'); }
    });
  }

  toggleSound() { this.sound = !this.sound; this.saveOptions(); }
  toggleVibe() { this.vibe = !this.vibe; this.saveOptions(); }
  toggleTheme() { this.theme = this.theme === 'sage' ? 'wood' : 'sage'; this.saveOptions(); }
  confirmUndo() {
    if (this.busy) return;
    const state = this.bus.state;
    if (state.g.request) return this.openSheet('request');
    wx.showModal({ title: '想悔一步棋？', content: '对方同意后，回到你上次落子前。',
      success: result => { if (result.confirm) this.request('悔棋'); }
    });
  }
  saveOptions() {
    wx.setStorageSync('five-for-you.options', { sound: this.sound, vibe: this.vibe, theme: this.theme, mode: this.mode });
    this.dirty = true;
  }

  navigate(tab) {
    this.tab = tab;
    this.scene = 'home';
    this.sel = -1;
    this.dirty = true;
    if (tab === 1) this.loadRecords();
  }

  async loadRecords() {
    if (this.pending || this.recordsLoading) return;
    const state = this.bus.state;
    if (!state) return;
    this.recordsLoading = true;
    this.recordsError = false;
    this.dirty = true;
    // Sequential calls keep cloud function concurrency small for this two-person room.
    try {
      const records = [];
      for (let id = state.n; id > Math.max(0, state.n - 6); id--) {
        const result = await this.bus.call('game', { id });
        if (result.record) records.push(result.record);
      }
      this.records = records;
    } catch (_) { this.recordsError = true; }
    finally { this.recordsLoading = false; this.dirty = true; }
  }
}
module.exports = Main;
