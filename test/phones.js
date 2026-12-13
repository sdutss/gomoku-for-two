'use strict';
const assert = require('node:assert/strict');
const RoomApp = require('../minigame/js/room/app');
const { dispatch } = require('../cloudfunctions/pair/room-v4');
const { memoryDatabase } = require('./simulation');

const frame = () => new Promise((resolve) => setImmediate(resolve));

async function phones(t, count = 2, size = [320, 568], accounts = [], platformOverrides = {}) {
  const db = memoryDatabase();
  const clients = [];
  for (let index = 0; index < count; index++) {
    const events = {},
      texts = [],
      modals = [],
      cards = [],
      messages = [],
      holds = new Map(),
      saved = {};
    const [width, height] = size;
    let rejectOnce;
    const network = { send: (_data, invoke) => invoke(), share: (card) => cards.push(card) };
    const gradient = { addColorStop() {} };
    const context = new Proxy(
      {
        setTransform() {
          texts.length = 0;
        },
        fillText(value) {
          texts.push(String(value));
        },
        measureText: (value) => ({ width: String(value).length * 12 }),
        createLinearGradient: () => gradient,
        createRadialGradient: () => gradient,
      },
      { get: (target, key) => target[key] || (() => {}) }
    );
    const platform = {
      createCanvas: () => ({ getContext: () => context }),
      getWindowInfo: () => ({
        windowWidth: width,
        windowHeight: height,
        safeArea: { top: 22, bottom: height - 12 },
      }),
      getMenuButtonBoundingClientRect: () => ({ bottom: 54 }),
      getStorageSync: (key) => structuredClone(saved[key]),
      setStorageSync(key, value) {
        if (rejectOnce === key) {
          rejectOnce = null;
          throw Error('本机空间不足');
        }
        if (Buffer.byteLength(JSON.stringify(value)) > 1024 * 1024) throw Error('超过单条存储上限');
        saved[key] = structuredClone(value);
      },
      removeStorageSync(key) {
        delete saved[key];
      },
      showModal: (options) => modals.push(options),
      shareAppMessage: (card) => network.share(card),
      showToast: (msg) => messages.push(msg.title),
      cloud: {
        init() {},
        callFunction({ data }) {
          return network.send(data, () => invoke(data));
        },
      },
    };
    async function invoke(data) {
      let result;
      try {
        result = await dispatch(
          db,
          'test-user-' + (accounts[index] === undefined ? index : accounts[index]),
          JSON.parse(JSON.stringify(data))
        );
      } catch (error) {
        result = { error: error.message };
      }
      const slow = holds.get(data.action);
      if (slow) {
        if (slow.once) holds.delete(data.action);
        await slow.wait;
      }
      return { result: JSON.parse(JSON.stringify(result)) };
    }
    for (const name of [
      'TouchStart',
      'TouchMove',
      'TouchEnd',
      'TouchCancel',
      'NetworkStatusChange',
      'Hide',
      'Show',
      'WindowResize',
      'ShareAppMessage',
    ]) {
      platform['on' + name] = (fn) => (events[name] = fn);
    }
    Object.assign(platform, platformOverrides);
    let app = new RoomApp(platform);
    const gesture = async (a, b = a) => {
      events.TouchStart({ touches: [a] });
      if (b !== a) events.TouchMove({ touches: [b] });
      events.TouchEnd({ touches: [], changedTouches: [b] });
      await frame();
    };
    const tap = async (id) => {
      const key = app.view.buttons.find((b) => (typeof id === 'string' ? b.id === id : id.test(b.id)));
      assert.ok(key, `${id} 不可点，当前有 ${app.view.buttons.map((b) => b.id)}`);
      return gesture({ x: app.view.left + key.x + key.w / 2, y: key.y + key.h / 2 });
    };
    const cell = (point) => {
      const grid = app.view.grid;
      assert.ok(grid, '缺少棋盘');
      const col = point.charCodeAt(0) - 65,
        row = Number(point.slice(1)) - 1;
      return { x: app.view.left + grid.x + col * grid.step, y: grid.y + row * grid.step };
    };
    const hold = (action, once = false) => {
      let release;
      const wait = new Promise((resolve) => (release = resolve));
      holds.set(action, { wait, release, once });
      t.after(release);
      return () => {
        holds.delete(action);
        release();
      };
    };
    t.after(() => {
      for (const deferred of holds.values()) deferred.release();
      events.Hide();
    });
    clients.push({
      get app() { return app; },
      tap,
      cell,
      gesture,
      hold,
      cards,
      messages,
      modals,
      network,
      events,
      rejectSave() {
        rejectOnce = 'five-for-you.room.v4';
      },
      get text() {
        return texts.join('\n');
      },
      get buttons() {
        return app.view.buttons.map(({ id, h }) => ({ id, h }));
      },
      async restart(card, restore) {
        events.Hide();
        await frame();
        if (restore) restore(saved['five-for-you.room.v4']);
        platform.getLaunchOptionsSync = () =>
          card ? { query: Object.fromEntries(new URLSearchParams(card.query)) } : {};
        app = new RoomApp(platform);
        await frame();
      },
      async open(card) {
        events.Show({ query: Object.fromEntries(new URLSearchParams(card.query)) });
        await frame();
      },
      async reload() {
        events.NetworkStatusChange({ isConnected: true });
        await frame();
      },
      async answer(confirm = true, content = '') {
        const modal = modals.shift();
        assert.ok(modal, '缺少确认框');
        if (modal.success) modal.success({ confirm, cancel: !confirm, content });
        await frame();
      },
      stone: (point, end) => gesture(cell(point), end ? cell(end) : undefined),
    });
    await frame();
  }
  return clients;
}
module.exports = { phones, frame };
