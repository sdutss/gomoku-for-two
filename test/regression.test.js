// 五子有你 · 本地审查用例。运行 node --test test/regression.test.js
// B 组覆盖已修复的交互问题，C 组为正常场景对照。
// 只调用项目本地代码。内存中的事务串行运行，不连接微信、云开发或真实用户数据。
const test = require('node:test');
const assert = require('node:assert/strict');
const RoomApp = require('../minigame/js/room/app');
const rules = require('../minigame/js/room/rules');
const { dispatch } = require('../cloudfunctions/pair/room-v4');
const tick = () => new Promise(resolve => setImmediate(resolve));

function setup(t, automatic = false) {
  let time = Date.UTC(2026, 11, 12, 1);
  if (!automatic) t.mock.method(Date, 'now', () => time);
  const advance = ms => { time += ms; };
  const docs = new Map();
  let tail = Promise.resolve();
  const db = {
    runTransaction(run) {
      const transaction = tail.then(async () => {
        const updates = new Map();
        const result = await run({
          collection: () => ({
            doc: id => ({
              async get() {
                const payload = updates.get(id) ?? docs.get(id);
                if (!payload) throw new Error('document does not exist');
                return { data: { payload } };
              },
              async set({ data }) { updates.set(id, data.payload); },
            }),
          }),
        });
        for (const [id, payload] of updates) docs.set(id, payload);
        return result;
      });
      tail = transaction.catch(() => {});
      return transaction;
    },
  };
  const call = (uid, action, args = {}) =>
    dispatch(db, uid, { version: 4, tableFlow: true, action, ...args }, automatic ? Date.now() : time);
  async function pair() {
    const { pairing } = await call('A', 'pairInvite');
    const { pin } = await call('B', 'join', { code: pairing.code });
    await call('A', 'pairApprove', { accept: true, pin });
  }
  function client(uid, width = 320, height = 568) {
    const events = {}, labels = [], notices = [], storage = new Map();
    const gradient = { addColorStop() {} };
    const ctx = new Proxy({
      createLinearGradient: () => gradient, createRadialGradient: () => gradient,
      measureText: value => ({ width: Array.from(value).length * 8 }),
      fillText: (str, x, y) => labels.push({ str, x, y }),
      setTransform: () => { labels.length = 0; },
    }, { get: (obj, key) => obj[key] ?? (() => {}) });
    const platform = {
      createCanvas: () => ({ getContext: () => ctx }),
      getWindowInfo: () => ({ windowWidth: width, windowHeight: height,
        safeArea: { top: 22, bottom: height - 12 } }),
      getMenuButtonBoundingClientRect: () => ({ bottom: 54 }),
      getStorageSync: k => structuredClone(storage.get(k)),
      setStorageSync: (k, v) => storage.set(k, structuredClone(v)),
      showToast: ({ title }) => notices.push(title),
      showModal: options => { events.modal = options; },
      shareAppMessage: options => { events.share = options; },
      onWindowResize() {},
    };
    for (const name of ['TouchStart', 'TouchMove', 'TouchEnd', 'TouchCancel', 'Hide', 'Show']) {
      platform['on' + name] = fn => { events[name] = fn; };
    }
    if (uid) platform.cloud = { init() {}, callFunction: async ({ data }) => {
      try { return { result: await call(uid, data.action, data) }; }
      catch (e) { return { result: { error: e.message } }; }
    } };
    // 手工安排轮询与棋钟检查，保留原版页面、点击、状态处理和云端逻辑。
    class ControlledApp extends RoomApp { scheduleSync() {} }
    const app = automatic ? new RoomApp(platform) : new ControlledApp(platform);
    const ids = () => app.view.buttons.map(b => b.id);
    const press = id => {
      const hit = app.view.buttons.find(b => b.id === id);
      assert.ok(hit, '未找到按钮 ' + id);
      return hit.action();
    };
    const texts = () => labels.map(label => label.str);
    t.after(() => {
      if (automatic) events.Hide();
      else { app.visible = false; app.cancelComputerTurn(); app.pauseReplay(); }
    });
    return { app, platform, events, ids, press, texts, notices };
  }
  async function start(mode = 'blitz') {
    await pair();
    const players = [client('A'), client('B')];
    const [a, b] = players.map(p => p.app);
    await a.refresh(); await b.refresh(); await a.refresh();
    await a.invite(mode); await b.refresh(); await b.homeInfo().action(); await a.refresh();
    await a.refresh(); await b.refresh(); advance(3000);
    await a.refresh(); await b.refresh(); await a.refresh();
    assert.ok([a, b].every(p => p.page === 'game' && p.room.game && !p.room.game.arrivals));
    return players;
  }
  return { advance, client, call, pair, start };
}

test('B01 同屏超时后，迟到的和棋确认不得改变赛果或重复入队', async t => {
  const { advance, client } = setup(t);
  const { app, press, events } = client();
  app.startLocal('blitz');
  const id = app.currentGame().id;
  advance(9900);
  press('game-menu'); press('sheet-1');
  assert.match(events.modal.title, /和棋/);
  advance(200);
  app.checkClock();
  assert.equal(app.storage.records[id].reason, '超时');
  events.modal.success({ confirm: true });
  const offline = [app.storage.records[id].reason, app.storage.pending.length];
  // 初次结算已经同步后，核对旧回调是否让云端和本机显示不同结果。
  const paired = setup(t);
  await paired.pair();
  const online = paired.client('A');
  await online.app.refresh();
  online.app.startLocal('blitz');
  const secondId = online.app.currentGame().id;
  paired.advance(9900); online.press('game-menu'); online.press('sheet-1');
  paired.advance(200); online.app.checkClock(); await tick();
  online.events.modal.success({ confirm: true }); await tick();
  const { record } = await paired.call('B', 'record', { id: secondId });
  const both = [online.app.storage.records[secondId].reason, record.reason];
  assert.deepEqual({ offline, both }, { offline: ['超时', 1], both: ['超时', '超时'] });
});

test('B02 已加载的联机记录在刷新失败时应保留并可重试', async t => {
  const { start } = setup(t);
  const [{ app, platform }] = await start();
  await app.act('resign', { game: app.currentGame().id });
  await tick();
  app.go('archive'); await tick();
  assert.equal(app.history.items.length, 1);
  platform.cloud.callFunction = async () => { throw new Error('模拟断网'); };
  await app.loadHistory();
  assert.deepEqual([app.history.items.length, app.history.stats.total], [1, 1]);
});

test('B03 对手请求和棋时，预选落点不应遮住和棋入口', async t => {
  const { start } = setup(t);
  const players = await start();
  const turn = players[0].app.currentGame().turn;
  const sender = players[turn].app, other = players[1 - turn];
  other.app.tapBoard(112);
  await sender.act('draw', { game: sender.currentGame().id });
  await other.app.refresh();
  assert.equal(other.app.currentGame().draw, turn);
  assert.equal(other.ids().includes('draw-pending'), true, '和棋请求已送达，页面上没有查看入口');
});

test('B04 人机练习时收到约棋，仍能看到落子确认并取消选点', async t => {
  const { pair, call, client } = setup(t);
  await pair();
  const { app, ids, texts } = client('A');
  await app.refresh();
  app.startComputer('easy');
  app.tapBoard(112); app.redraw();
  assert.ok(ids().includes('clear'));
  await call('B', 'offer', { mode: 'blitz', requireAcceptance: true });
  await app.refresh();
  assert.ok(ids().includes('game-offer'));
  assert.deepEqual([ids().includes('clear'), texts().includes('再点此处落子')], [true, true]);
});

test('B05 同屏结算进入回放后，返回应回到刚才的结果页', async t => {
  const { client } = setup(t);
  const { app, press, events } = client();
  app.startLocal();
  app.tapBoard(112); await app.tapBoard(112);
  press('game-menu'); press('sheet-1'); events.modal.success({ confirm: true });
  assert.equal(app.page, 'result');
  press('replay-result'); assert.equal(app.page, 'replay');
  press('back');
  assert.equal(app.page, 'result');
});

test('B06 限时同屏从棋盘返回后，棋室仍应显示剩余时间或离开前提醒', async t => {
  const { client, advance, pair } = setup(t);
  await pair();
  const { app, press, events, texts, notices } = client('A');
  await app.refresh();
  app.startLocal('blitz'); advance(3000);
  press('back');
  const feedback = [...texts(), ...notices, events.modal?.content].join(' ');
  advance(8000); app.checkClock();
  assert.equal(Object.values(app.storage.records)[0].reason, '超时');
  assert.match(feedback, /计时|棋钟|倒计时|剩余|07|7\s*秒/);
});

test('B07 联机准备后从棋室改去棋谱复盘，应撤回准备', async t => {
  const { start, call } = setup(t);
  const [{ app, press }] = await start();
  const first = app.currentGame();
  await call(first.turn === 0 ? 'A' : 'B', 'move', { game: first.id, ply: 0, i: 112 });
  await app.refresh();
  await app.act('resign', { game: app.currentGame().id }); await tick();
  await press('rematch-result');
  assert.equal(app.room.nextRound.ready[0], true);
  press('back'); press('tab-archive'); await tick();
  press('recent-' + app.room.nextRound.after); await tick();
  assert.equal(app.page, 'replay');
  assert.equal((await call('B', 'sync')).nextRound.ready[0], false);
});


test('B08 一方翻页前对方刚产生一盘新记录，分页不能重复旧记录', async t => {
  const { advance, call, client, pair } = setup(t);
  await pair();
  async function add(i) {
    advance(100);
    const game = rules.createGame('local-sample' + i, 'local', 0, Date.now());
    rules.finish(game, 0, '认输', Date.now());
    await call('B', 'pushLocal', { record: game });
  }
  for (let i = 0; i < 17; i++) await add(i);
  const { app } = client('A');
  await app.refresh(); await app.loadHistory();
  assert.equal(app.history.items.length, 16);
  assert.ok(app.history.more);
  await add(17);
  await app.loadHistory(true);
  const ids = app.history.items.map(item => item.id);
  assert.ok(ids.length >= 17, '次页不能被丢弃');
  assert.equal(new Set(ids).size, ids.length, '翻页后出现重复的棋谱 ID');
});

test('B09 同屏闪电棋切去联机前应提示，避免无感超时', async t => {
  const { client, call, pair, advance } = setup(t);
  await pair();
  const { app, events, press, notices } = client('A');
  await app.refresh();
  app.startLocal('blitz');
  await call('B', 'offer', { mode: 'slow', requireAcceptance: true });
  await app.refresh();
  press('game-offer');
  const warning = events.modal.content;
  events.modal.success({ confirm: true });
  await tick();
  advance(11000); app.checkClock();
  const lost = Object.values(app.storage.records).some(row => row.reason === '超时');
  assert.equal(lost && !/超时|计时|棋钟|倒计时/.test(warning + notices.join(' ')), false,
    '只提示“' + warning + '”，切走后同屏仍判超时');
});

test('B10 双方开局就绪消息各间隔 4.2 秒时，应能开局或明确提示网络问题', async t => {
  const { client, pair, advance } = setup(t);
  await pair();
  const a = client('A'), b = client('B');
  await a.app.refresh(); await b.app.refresh(); await a.app.refresh();
  await a.app.invite('blitz'); await b.app.refresh(); await b.app.homeInfo().action(); await a.app.refresh();
  for (let i = 0; i < 8; i++) {
    await a.app.refresh(); await b.app.refresh();
    if (!b.app.currentGame().arrivals) break;
    advance(4200);
  }
  const active = b.app.currentGame();
  const visible = [...b.texts(), ...b.notices].join(' ');
  assert.ok(active.deadline || /网络|重连|过慢|重试/.test(visible),
    '8 轮就绪同步后仍未开局，画面提示 ' + visible);
});

test('B11 接局后主动切到棋谱，迟到的回包不应强制跳页', async t => {
  const { client, call, pair } = setup(t);
  await pair();
  const { app, platform, press } = client('A');
  await call('B', 'offer', { mode: 'blitz', requireAcceptance: true });
  await app.refresh();
  const send = platform.cloud.callFunction;
  let resume;
  const delayed = new Promise(resolve => { resume = resolve; });
  platform.cloud.callFunction = async req => {
    if (req.data.action === 'accept') await delayed;
    return send(req);
  };
  const pending = press('home-同意开局');
  press('tab-archive');
  assert.equal(app.page, 'archive');
  resume(); await pending;
  assert.equal(app.page, 'archive', '接局响应覆盖了用户刚刚切换的页面');
});

test('B12 等待落子回执期间，联机棋钟和对手落子仍应能通过同步恢复', async t => {
  if (process.env.WZYN_WALL_CLOCK === '1') return verifyRealClock(t);
  const { start, advance } = setup(t);
  const players = await start();
  const { app, platform } = players[players[0].app.currentGame().turn];
  const send = platform.cloud.callFunction;
  let release;
  const held = new Promise(resolve => { release = resolve; });
  platform.cloud.callFunction = async req => {
    const response = await send(req);
    if (req.data.action === 'move') await held;
    return response;
  };
  app.tapBoard(112); const moving = app.tapBoard(112);
  await tick();
  const other = players[1 - app.room.seat].app;
  await other.refresh();
  assert.equal(other.currentGame().moves.length, 1);
  advance(1000); other.tapBoard(127); await other.tapBoard(127);
  advance(8000); app.checkClock(); await app.refresh();
  assert.equal(other.currentGame().moves.length, 2);
  const observed = app.currentGame().moves.length;
  release(); await moving;
  assert.equal(observed, 2, '服务器已有两手，原客户端的同步被挂起的请求挡住');
});

test('B13 人机练习切到微信，再点约棋卡返回，答应之前应保留练习页面', async t => {
  const { client, pair, call } = setup(t);
  await pair();
  const { app, events, ids } = client('A');
  await app.refresh(); app.startComputer('easy');
  app.tapBoard(112); await app.tapBoard(112);
  const id = app.currentGame().id;
  events.Hide();
  const { offer } = await call('B', 'offer', { mode: 'blitz', requireAcceptance: true });
  events.Show({ query: { offer: offer.id } }); await app.refresh();
  assert.ok(app.room.offer && !app.room.game);
  const preserved = app.page === 'game' && app.currentGame()?.id === id;
  assert.ok(preserved || ids().includes('resume-computer'),
    '打开卡片后页名为 ' + app.page + '，没有继续原练习的入口');
});

test('B14 先同屏、后以受邀者身份配对，不应把本人胜场静默记给对方', async t => {
  const { client, call } = setup(t);
  await call('A', 'profile', { name: '阿月' });
  await call('B', 'profile', { name: '阿繁' });
  const { app, press, events } = client('B');
  await app.refresh();
  assert.equal(app.names[0], '阿繁');
  app.startLocal('slow');
  // 轮到第 2 席认输，让配对前的本人（第 1 席）获胜，无需随机指定先手。
  if (app.currentGame().turn === 0) { app.tapBoard(112); await app.tapBoard(112); }
  press('game-menu'); press('sheet-2'); events.modal.success({ confirm: true });
  await tick();
  assert.equal(app.record.winner, 0);
  assert.equal(app.names[app.record.winner], '阿繁');
  const id = app.record.id;
  const { pairing } = await call('A', 'sync');
  app.captureEntry({ query: { pair: pairing.code } }); await app.refresh();
  await app.pairGuest();
  const owner = await call('A', 'sync');
  await call('A', 'pairApprove', { pin: owner.applicant.pin, accept: true });
  await app.refresh();
  assert.equal(app.room.seat, 1);
  const { history } = await call('B', 'history');
  const row = history.items.find(r => r.id === id);
  if (!row) return assert.ok(app.storage.records[id], '未导入的原始棋谱应留在本机');
  assert.equal(app.names[row.winner], '阿繁',
    '原第 1 席“阿繁”成为第 2 席，同屏记录仍以第 1 席作为赢家');
});

test('B15 双方同名时，首页两席仍应有可辨认的身份', async t => {
  const { pair, call, client } = setup(t);
  await pair();
  for (const uid of ['A','B']) await call(uid, 'profile', { name: '小熊' });
  const { app, texts } = client('B');
  const portraits = [];
  app.view.portraits = ['熊', '兔'];
  app.view.ctx.drawImage = image => { portraits.push(image); };
  await app.refresh();
  assert.ok(new Set(app.names).size === 2 || new Set(portraits.slice(-2)).size === 2 ||
    texts().some(s => /自己|我方|对方|\bTA\b|（我）/.test(s)),
    '两个座位均显示“小熊”，头像也相同，缺少本人标记');
});

test('B16 双机断网后，倒计时归零不能只显示确认超时，要说明连接问题并提供恢复路径', async t => {
  const { start, advance } = setup(t);
  const [a] = await start();
  a.platform.cloud.callFunction = async () => { throw new Error('模拟断网'); };
  advance(20000); a.app.checkClock(); await tick();
  assert.ok(a.app.cloudError);
  assert.match(a.texts().join(' '), /断网|连接|网络|重试|同步失败/);
});

test('C01 对照 · 超时后取消和棋弹窗，双方都只读到一次超时', async t => {
  const { advance, client, pair, call } = setup(t);
  await pair();
  const { app, events, press } = client('A');
  await app.refresh();
  app.startLocal('blitz');
  const id = app.currentGame().id;
  advance(9900); press('game-menu'); press('sheet-1');
  advance(200); app.checkClock(); await tick();
  events.modal.success({ confirm: false });
  assert.equal(app.storage.records[id].reason, '超时');
  const history = (await call('B', 'history')).history;
  assert.equal(history.items.length, 1);
  assert.equal(history.items[0].reason, '超时');
});

test('C02 对照 · 约棋接受后只有一人入座不走钟，两人按 4 秒间隔报到能拿到完整首手', async t => {
  const { pair, call, advance } = setup(t);
  await pair();
  const { offer } = await call('A', 'offer', { mode: 'blitz', requireAcceptance: true });
  const { game } = await call('B', 'accept', { offer: offer.id });
  const board = game.id;
  await call('A', 'sync', { board }); advance(15000);
  const waiting = await call('A', 'sync', { board });
  assert.equal(waiting.game.deadline, 0);
  await call('B', 'sync', { board }); advance(4000);
  await call('A', 'sync', { board });
  const live = (await call('B', 'sync', { board })).game;
  assert.equal(live.deadline - live.started, 10000);
});

test('C03 对照 · 从结果页直接点回放，云端准备会撤销', async t => {
  const { start, call } = setup(t);
  const players = await start();
  const { app, press } = players[0];
  const first = players[app.currentGame().turn].app;
  first.tapBoard(112); await first.tapBoard(112);
  await app.refresh();
  await app.act('resign', { game: app.currentGame().id }); await tick();
  await press('rematch-result');
  assert.equal(app.room.nextRound.ready[0], true);
  await press('replay-result');
  assert.equal(app.page, 'replay');
  assert.equal((await call('B', 'sync')).nextRound.ready[0], false);
});

test('C04 对照 · 正常从后台恢复时，可以继续原练习', async t => {
  const { client, pair } = setup(t);
  await pair();
  const { app, events } = client('A');
  await app.refresh(); app.startComputer('easy');
  app.tapBoard(112); await app.tapBoard(112);
  const id = app.currentGame().id;
  events.Hide(); events.Show({}); await app.refresh();
  assert.equal(app.page, 'game');
  assert.equal(app.currentGame().id, id);
});

test('C05 对照 · 不预选落点时，同一和棋请求可见', async t => {
  const { start } = setup(t);
  const players = await start();
  const turn = players[0].app.currentGame().turn;
  const sender = players[turn].app, other = players[1 - turn];
  await sender.act('draw', { game: sender.currentGame().id });
  await other.app.refresh();
  assert.ok(other.ids().includes('draw-pending'));
});

test('C06 对照 · 断开一次棋谱刷新后重试，云端原记录仍可读取', async t => {
  const { start } = setup(t);
  const [{ app, platform }] = await start();
  const id = app.currentGame().id;
  await app.act('resign', { game: id }); await tick();
  app.go('archive'); await tick();
  const send = platform.cloud.callFunction;
  platform.cloud.callFunction = async () => { throw new Error('模拟断网'); };
  await app.loadHistory();
  platform.cloud.callFunction = send;
  await app.loadHistory();
  assert.deepEqual(app.history.items.map(item => item.id), [id]);
});


// 可选慢速复测。保留真实定时器和 scheduleSync，只有云端响应经过内存模拟。
// WZYN_WALL_CLOCK=1 node --test --test-name-pattern=B12 test/regression.test.js
async function verifyRealClock(t) {
  const delay = ms => new Promise(resolve => setTimeout(resolve, Math.max(0, ms)));
  async function until(predicate) {
    const limit = Date.now() + 14000;
    while (!predicate()) {
      if (Date.now() > limit) throw new Error('未达到准备状态，请查看前置流程');
      await delay(30);
    }
  }
  const { pair, client } = setup(t, true);
  await pair();
  const players = [client('A'), client('B')];
  const [a, b] = players.map(p => p.app);
  await until(() => [a, b].every(p => p.room.access === 'bound' && !p.refreshing));
  await a.refresh(); await a.invite('blitz');
  await until(() => b.room.offer);
  await b.homeInfo().action();
  await until(() => [a, b].every(p => p.page === 'game' && p.room.game && !p.room.game.arrivals));
  const first = players[a.currentGame().turn], other = players[1 - a.currentGame().turn];
  const { app, platform } = first;
  let release, refreshes = 0;
  const held = new Promise(resolve => { release = resolve; });
  const send = platform.cloud.callFunction;
  platform.cloud.callFunction = async req => {
    if (req.data.action === 'sync') refreshes++;
    const response = await send(req);
    if (req.data.action === 'move') await held;
    return response;
  };
  const start = Date.now();
  app.tapBoard(112); const moving = app.tapBoard(112);
  const status = p => {
    const clock = p.texts().find(s => /^\d\d$/.test(s));
    return (p.app.currentGame()?.moves.length ?? '终局') + ' 手，显示 ' + (clock ?? '无') + ' 秒';
  };
  let confirmed;
  try {
    await until(() => other.app.currentGame()?.moves.length === 1);
    await delay(start + 1000 - Date.now());
    other.app.tapBoard(127); await other.app.tapBoard(127);
    assert.equal(other.app.currentGame().moves.length, 2);
    await delay(start + 9000 - Date.now());
    confirmed = app.currentGame()?.moves.length;
    t.diagnostic('第 9 秒，先手端 ' + status(first) + '，后手端 ' + status(other)
      + '，先手端在等待期间发出 ' + refreshes + ' 次同步请求');
  } finally { release(); await moving; }
  await delay(850);
  t.diagnostic('放行后，先手端 ' + status(first) + '，后手端 ' + status(other));
  assert.equal(confirmed, 2, '回执未到时仍应能同步到第二手');
}
