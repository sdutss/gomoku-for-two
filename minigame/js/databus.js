const { initial, reduce, upgradeRoom } = require('./engine');
const { env } = require('./config');
const key = 'five-for-you.game.v3';

class DataBus {
  constructor() {
    this.remote = true;
    this.state = null;
    this.player = 0;
    this.bound = false;
    this.offset = 0;
    this.meta = {};
    this.localData = wx.getStorageSync(key) || { state: initial(), records: {} };
    upgradeRoom(this.localData.state);
    wx.cloud.init({ env });
  }

  async call(k, args = {}, actor) {
    let result;
    const s = this.state;
    const event = { k, rev: s ? s.rev : -1, game: s && s.g ? s.g.id : 0, ...args };
    if (this.remote) {
      const response = await wx.cloud.callFunction({ name: 'pair', data: event });
      result = response.result;
      if (!result || result.error) throw Error(result && result.error || '云端没有响应');
      if (k === 'game') return result;
    } else {
      // Work on a copy, so a failed rule check cannot leave half a move in storage.
      const data = JSON.parse(JSON.stringify(this.localData));
      const state = data.state;
      let p = actor == null ? (state.phase === 'play' ? state.g.turn : 0) : actor;
      if (k === 'game') return { record: data.records[args.id] };
      if (k === 'startLocal') {
        const next = state.phase === 'over' && !state.series.done;
        reduce(state, p, { ...event, k: next ? 'next' : 'offer' });
        reduce(state, 1 - p, { k: next ? 'next' : 'accept', rev: state.rev });
      } else {
        const out = reduce(state, p, event);
        if (out.game) data.records[out.game.id] = out.game;
      }
      wx.setStorageSync(key, data);
      this.localData = data;
      if (state.phase === 'play') p = state.g.request ? 1 - state.g.request.p : state.g.turn;
      result = { s: state, p, bound: true, now: Date.now() };
    }
    if (result.locked || result.waiting) {
      this.meta = result;
      return result;
    }
    if (result.now) this.offset = result.now - Date.now();
    if (result.s) this.state = result.s;
    if (result.p != null) this.player = result.p;
    if (result.bound != null) this.bound = result.bound;
    this.meta = result;
    return result;
  }

  remaining() {
    const s = this.state;
    if (!s || s.phase !== 'play') return 0;
    return Math.max(0, Math.ceil((s.g.end - Date.now() - this.offset) / 1000));
  }
}
module.exports = DataBus;
