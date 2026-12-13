const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../minigame/js/room/rules');
const { dispatch } = require('../cloudfunctions/pair/room-v4');

function fixture() {
  const docs = new Map([['home', JSON.stringify({ guest: 'legacy-guest' })]]);
  let tail = Promise.resolve();
  const db = {
    runTransaction(callback) {
      const result = tail.then(() => transact(callback));
      tail = result.catch(() => {});
      return result;
    },
  };
  async function transact(callback) {
    const changes = new Map();
    const result = await callback({
      collection(collection) {
        assert.equal(collection, 'duo');
        return {
          doc(id) {
            return {
              async get() {
                if (!changes.has(id) && !docs.has(id)) throw Error('document does not exist');
                return { data: { payload: changes.get(id) || docs.get(id) } };
              },
              async set({ data }) { changes.set(id, data.payload); },
            };
          },
        };
      },
    });
    for (const [id, payload] of changes) docs.set(id, payload);
    return result;
  }
  let now = 1760000000000;
  const call = (uid, action, args = {}) => dispatch(db, uid, { action, ...args }, now++);
  return { docs, call, advance: (ms) => { now += ms; } };
}

async function pair(call, inviter = 'owner', partner = 'guest', nickname = '') {
  const { pairing } = await call(inviter, 'pairInvite');
  const waiting = await call(partner, 'join', { code: pairing.code, name: nickname });
  assert.equal(waiting.access, 'waiting');
  const room = await call(inviter, 'pairApprove', { pin: waiting.pin, accept: true });
  assert.equal(room.access, 'bound');
}

const points = [112, 127, 113, 128, 114, 129, 115, 130, 116];

function twoPlySolution(puzzle) {
  const attempt = rules.createPuzzle('try', puzzle.id, 0);
  const initialBoard = rules.boardAt(puzzle.seed);
  for (const [i, color] of initialBoard.entries()) {
    assert.equal(rules.winningLine(initialBoard, i).length, 0, 'seed cannot already have five');
    if (color === 0) {
      initialBoard[i] = 1;
      assert.equal(rules.winningLine(initialBoard, i).length, 0, 'both players need a move');
      initialBoard[i] = 0;
    }
  }
  rules.solveMove(attempt, 0, puzzle.first);
  assert.equal(attempt.turn, 1);
  assert.equal(attempt.status, 'playing');
  const board = rules.boardAt([...puzzle.seed, ...attempt.moves]);
  const second = board.findIndex((color, i) => {
    if (color) return false;
    const next = { ...attempt, moves: attempt.moves.slice() };
    return rules.solveMove(next, 1, i).status === 'solved';
  });
  assert.ok(second >= 0);
  return second;
}

test('six cooperative puzzles require a first move and a legal response from each seat', () => {
  assert.equal(rules.puzzles.length, 6);
  for (const puzzle of rules.puzzles) twoPlySolution(puzzle);
});

test('fresh pairing is independent from old room data and admits only two accounts', async () => {
  const { docs, call } = fixture();
  assert.equal((await call('legacy-guest', 'sync')).access, 'owner');
  await pair(call);
  assert.equal((await call('guest', 'sync')).seat, 1);
  await assert.rejects(call('another', 'history'), /配对/);
  assert.deepEqual(JSON.parse(docs.get('home')), { guest: 'legacy-guest' });
});

test('a permission error is not treated as an empty room', async () => {
  const error = Object.assign(Error('permission denied'), { errCode: -502005 });
  const db = {
    runTransaction: (callback) => callback({
      collection: () => ({ doc: () => ({ get: async () => { throw error; } }) }),
    }),
  };
  await assert.rejects(dispatch(db, 'owner', { action: 'sync' }), /permission denied/);
});

test('remote moves are checked, repeated writes are safe, and both choices reveal together', async () => {
  const { call } = fixture();
  await pair(call);
  const { offer } = await call('owner', 'offer');
  const room = await call('guest', 'accept', { offer: offer.id });
  const id = room.game.id;
  const black = room.game.black ? 'guest' : 'owner';
  const white = room.game.black ? 'owner' : 'guest';
  await assert.rejects(call(white, 'move', { game: id, ply: 0, i: points[0] }), /轮到/);
  for (const [ply, i] of points.entries()) {
    await call(ply % 2 ? white : black, 'move', { game: id, ply, i });
  }
  assert.equal((await call(black, 'move', { game: id, ply: 8, i: points[8] })).moved, true);
  assert.equal((await call('guest', 'history')).history.stats.total, 1);
  await call(black, 'pick', { id, ply: 3 });
  const hidden = (await call(white, 'record', { id })).record;
  assert.deepEqual(hidden.picks, [null, null]);
  assert.equal(hidden.otherPicked, true);
  await call(black, 'pick', { id, ply: 4 });
  const reveal = (await call(white, 'pick', { id, ply: 6 })).record;
  assert.equal(reveal.picks[room.game.black], 4);
  assert.equal(reveal.picks[1 - room.game.black], 6);
  const branch = await call('owner', 'offer', { origin: { id, ply: 6 } });
  const practice = (await call('guest', 'accept', { offer: branch.offer.id })).game;
  assert.equal(practice.source, 'practice');
  assert.equal(practice.moves.length, 5);
  assert.equal(practice.turn, 1 - room.game.black);
  await call('guest', 'resign', { game: practice.id });
  const history = (await call('owner', 'history')).history;
  assert.equal(history.items.length, 2);
  assert.equal(history.stats.total, 1);
});

test('offline same-device outcomes are verified and included only once', async () => {
  const { call } = fixture();
  await pair(call);
  const game = rules.createGame('local-123456', 'local', 0, 1760000000000);
  for (const i of points) rules.place(game, game.turn, i, 1760000000001);
  await call('owner', 'pushLocal', { record: game });
  await call('guest', 'pushLocal', { record: game });
  assert.equal((await call('owner', 'history', { mode: 'local' })).history.stats.total, 1);
  assert.equal((await call('owner', 'history', { mode: 'remote' })).history.stats.total, 0);
  const invalid = { ...game, id: 'local-654321', moves: [...game.moves, { i: 0, color: 1 }] };
  await assert.rejects(call('guest', 'pushLocal', { record: invalid }));
});

test('each timed move gets a fresh clock and the cloud settles a late move once', async () => {
  const { call, advance } = fixture();
  await pair(call);
  const { offer } = await call('owner', 'offer', { mode: 'blitz' });
  const started = (await call('guest', 'accept', { offer: offer.id })).game;
  assert.equal(started.deadline - started.started, 10000);
  const first = started.black === 0 ? 'owner' : 'guest';
  const second = started.black === 0 ? 'guest' : 'owner';
  advance(8800);
  const next = await call(first, 'move', { game: started.id, ply: 0, i: 112 });
  assert.equal(next.game.deadline - next.now, 10000);
  advance(10000);
  const ended = await call(second, 'move', { game: started.id, ply: 1, i: 114 });
  assert.equal(ended.game, null);
  assert.equal(ended.moved, undefined);
  const { record } = await call(first, 'record', { id: started.id });
  assert.equal(record.reason, '超时');
  assert.equal(record.winner, started.black);
  assert.equal(record.moves.length, 1);
  assert.equal((await call(second, 'history')).history.stats.total, 1);
});

test('existing series archives stay compatible and new series invitations become single 45s games', async () => {
  const { call, docs } = fixture();
  await pair(call);
  const { offer } = await call('owner', 'offer', { mode: 'series' });
  assert.equal(offer.mode, 'timed45');
  const roomKey = (await call('owner', 'sync')).roomId;
  const oldRoom = JSON.parse(docs.get(roomKey));
  oldRoom.offer.mode = 'series';
  docs.set(roomKey, JSON.stringify(oldRoom));
  const first = (await call('guest', 'accept', { offer: offer.id })).game;
  assert.equal(first.deadline - first.started, 45000);
  await call('guest', 'resign', { game: first.id });
  const waiting = await call('owner', 'seriesReady', { id: first.id });
  assert.deepEqual(waiting.seriesWait.ready, [true, false]);
  assert.deepEqual(waiting.seriesWait.wins, [1, 0]);
  assert.equal(waiting.game, null);
  const second = (await call('guest', 'seriesReady', { id: first.id })).game;
  assert.equal(second.black, 1 - first.black);
  assert.equal(second.series.number, 2);
  assert.deepEqual(second.series.wins, [1, 0]);
  const after = await call('guest', 'resign', { game: second.id });
  assert.equal(after.seriesWait, null);
  const { record } = await call('owner', 'record', { id: second.id });
  assert.deepEqual(record.series.wins, [2, 0]);
  assert.equal(record.series.done, true);
  assert.equal((await call('owner', 'history')).history.stats.total, 2);
});

test('cooperative puzzle persists across handover, retries, and repeated completion', async () => {
  const { call } = fixture();
  await pair(call);
  const puzzle = rules.puzzles[0];
  const { puzzle: attempt } = await call('guest', 'puzzleStart', { puzzleId: puzzle.id });
  const failure = await call('guest', 'puzzleMove', { id: attempt.id, step: 0, i: 0 });
  assert.equal(failure.puzzle.status, 'retry');
  const retried = await call('guest', 'puzzleRetry', { id: attempt.id });
  const id = retried.puzzle.id;
  const first = await call('guest', 'puzzleMove', { id, step: 0, i: puzzle.first });
  assert.equal(first.puzzle.turn, 0);
  assert.equal((await call('owner', 'sync')).puzzle.moves.length, 2);
  const i = twoPlySolution(puzzle);
  const solved = await call('owner', 'puzzleMove', { id, step: 2, i });
  assert.equal(solved.puzzle.status, 'solved');
  const repeated = await call('owner', 'puzzleMove', { id, step: 2, i });
  assert.deepEqual(repeated.solved, [puzzle.id]);
});

test('all computer levels take an immediate win and stop a single winning threat', () => {
  const { chooseMove, levels } = require('../minigame/js/room/computer');
  const point = (x, y) => y * rules.SIZE + x;
  const four = [5, 6, 7, 8].map((x) => ({ i: point(x, 7), color: 1 }));
  const moves = [...four, { i: point(4, 7), color: 2 }];
  for (const { id } of levels) {
    assert.equal(chooseMove([], 1, id), point(7, 7));
    assert.equal(chooseMove(moves, 1, id), point(9, 7));
    const response = chooseMove(moves, 2, id);
    assert.ok(rules.valid(response));
    assert.equal(rules.boardAt(moves)[response], 0);
  }
  for (const { id } of levels) assert.equal(chooseMove(moves, 2, id), point(9, 7));

  const board = Array.from({ length: rules.SIZE ** 2 }, (_, i) => ({ i, color: i % 2 + 1 }));
  assert.equal(chooseMove(board, 1, 'hard'), null);
});

test('hard takes a continuous-four win that the previous engine misses', () => {
  const { chooseMove } = require('../minigame/js/room/computer');
  const game = rules.createGame('forcing-line', 'computer', 0, 1);
  const opening = [176, 82, 94, 98, 55, 142, 69, 52, 139, 141, 173, 113, 156, 169, 56];
  for (const i of opening) rules.place(game, game.turn, i, 1);
  assert.equal(chooseMove(game.moves, 2, 'easy'), 143);
  for (const answer of [155, 112, 85]) {
    const move = chooseMove(game.moves, 2, 'hard');
    rules.place(game, 1, move, 2);
    const board = rules.boardAt(game.moves);
    const winningPoints = [];
    for (let i = 0; i < board.length; i++) {
      if (board[i]) continue;
      board[i] = 2;
      if (rules.winningLine(board, i).length) winningPoints.push(i);
      board[i] = 0;
    }
    assert.deepEqual(winningPoints, [answer]);
    rules.place(game, 0, answer, 3);
  }
  const fork = chooseMove(game.moves, 2, 'hard');
  assert.equal(fork, 100);
  rules.place(game, 1, fork, 4);
  rules.place(game, 0, 101, 5);
  rules.place(game, 1, chooseMove(game.moves, 2, 'hard'), 6);
  assert.equal(game.winner, 1);
});

test('hard finds a win that starts with a live three', () => {
  const { chooseMove } = require('../minigame/js/room/computer');
  const opening = [68, 108, 109, 145, 160, 101, 69, 85, 111, 116];
  const game = rules.createGame('three-threat', 'computer', 0, 1);
  for (const i of opening) rules.place(game, game.turn, i, 1);
  const attack = chooseMove(game.moves, 1, 'hard');
  rules.place(game, 0, attack, 2);
  const board = rules.boardAt(game.moves);
  for (let i = 0; i < board.length; i++) {
    if (board[i]) continue;
    board[i] = 1;
    assert.equal(rules.winningLine(board, i).length, 0);
    board[i] = 0;
  }
  for (let i = 0; i < 22 && !game.ended; i++) {
    const { turn } = game;
    rules.place(game, turn, chooseMove(game.moves, turn + 1, turn ? 'medium' : 'hard'), 3 + i);
  }
  assert.equal(game.winner, 0);
});

test('hard opening replies are legal for rotated positions', () => {
  const { openingMove } = require('../minigame/js/room/computer-openings');
  const rotate = (i) => (i % rules.SIZE) * rules.SIZE + rules.SIZE - 1 - Math.floor(i / rules.SIZE);
  const moves = [{ i: 64, color: 1 }, { i: 65, color: 2 }, { i: 79, color: 1 }];
  const move = openingMove(moves, 2);
  assert.ok(rules.valid(move));
  assert.equal(rules.boardAt(moves)[move], 0);
  const rotated = moves.map(({ i, color }) => ({ i: rotate(i), color }));
  assert.equal(openingMove(rotated, 2), rotate(move));
});

const RoomApp = require('../minigame/js/room/app');

function testPlatform() {
  const gradient = { addColorStop() {} };
  const context = new Proxy({
    createLinearGradient: () => gradient, createRadialGradient: () => gradient,
    measureText: (value) => ({ width: value.length * 8 }),
  }, { get: (target, key) => target[key] || (() => {}) });
  const events = {};
  const storage = {};
  const platform = {
    createCanvas: () => ({ getContext: () => context }),
    getWindowInfo: () => ({ windowWidth: 320, windowHeight: 568, safeArea: { top: 22, bottom: 556 } }),
    getMenuButtonBoundingClientRect: () => ({ bottom: 54 }),
    getStorageSync: (key) => storage[key],
    setStorageSync(key, value) { storage[key] = value; },
    onTouchStart: (fn) => { events.start = fn; },
    onTouchMove: (fn) => { events.move = fn; },
    onTouchEnd: (fn) => { events.end = fn; },
    onTouchCancel() {},
    onHide: (fn) => { events.hide = fn; },
    onShow: (fn) => { events.show = fn; },
    onWindowResize() {},
    showModal(options) { options.success({ confirm: true }); },
    showToast() {},
  };
  return { platform, events, storage };
}

test('small-screen touch, computer turns and replay keep shared records separate', async (t) => {
  const { platform, events, storage } = testPlatform();
  const app = new RoomApp(platform);
  t.after(() => events.hide());
  events.hide();
  app.visible = true;
  const feedback = [];
  app.placementFeedback = (vibrate = true) => feedback.push(vibrate);
  app.startLocal();
  const { x, y, step } = app.view.grid;
  const tap = (clientX, clientY) => {
    const touch = { clientX, clientY };
    events.start({ touches: [touch] });
    events.end({ changedTouches: [touch] });
  };
  assert.ok(step >= 20);
  const back = app.view.buttons.find((hit) => hit.id === 'back');
  assert.ok(back.w >= 70 && back.h >= 44);
  tap(x + step, y);
  assert.equal(app.selection, 1);
  assert.equal(app.storage.local.moves.length, 0);
  tap(x, y);
  assert.equal(app.selection, 0);
  assert.equal(app.storage.local.moves.length, 0);
  tap(x, y);
  assert.equal(app.selection, -1);
  assert.deepEqual(app.storage.local.moves, [{ i: 0, color: 1 }]);
  assert.equal(app.storage.local.turn, 1 - app.storage.local.black);
  assert.deepEqual(storage['five-for-you.room.v4'].local.moves, app.storage.local.moves);

  const button = (id) => {
    const hit = app.view.buttons.find((item) => item.id === id);
    assert.ok(hit, id + ' must be visible');
    tap(hit.x + hit.w / 2, hit.y + hit.h / 2);
  };
  const touch = (i) => ({ clientX: x + (i % 15) * step, clientY: y + Math.floor(i / 15) * step });
  events.start({ touches: [touch(1)] });
  events.move({ touches: [touch(2)] });
  events.end({ changedTouches: [touch(2)] });
  assert.equal(app.selection, 2);
  assert.equal(app.storage.local.moves.length, 1);
  app.go('home');
  assert.ok(!app.view.buttons.some((hit) => hit.id === 'mode-series'));
  assert.ok(!app.view.buttons.some((hit) => hit.id === 'co-op'));
  assert.ok(app.view.buttons.some(hit => hit.id === 'resume-local'));
  app.startMenu();
  for (const id of ['classic', 'blitz', 'timed45', 'slow']) assert.ok(app.view.buttons.some((hit) => hit.id === 'mode-' + id));
  button('back');
  button('computer');
  for (const id of ['easy', 'medium', 'hard']) assert.ok(app.view.buttons.some((hit) => hit.id === 'computer-' + id));
  button('computer-hard');
  assert.equal(app.currentGame().difficulty, 'hard');
  assert.equal(app.currentGame().turn, 0);
  const cpuGrid = app.view.grid;
  tap(cpuGrid.x + cpuGrid.step * 7, cpuGrid.y + cpuGrid.step * 7);
  assert.equal(app.currentGame().moves.length, 0);
  tap(cpuGrid.x + cpuGrid.step * 7, cpuGrid.y + cpuGrid.step * 7);
  assert.equal(app.currentGame().moves.length, 1);
  assert.ok(app.view.grid);
  tap(cpuGrid.x, cpuGrid.y);
  assert.equal(app.currentGame().moves.length, 1);

  assert.equal(app.selection, 0);
  events.hide();
  assert.equal(app.computerTurn, null);
  events.show();
  const deadline = Date.now() + 7000;
  while (app.currentGame().moves.length < 2 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(app.currentGame().moves.length, 2);
  assert.equal(app.currentGame().turn, 0);
  assert.deepEqual(feedback.slice(-2), [true, false]);
  events.hide();
  app.visible = true;

  button('game-menu');
  button('sheet-1');
  assert.equal(app.page, 'result');
  assert.equal(app.record.source, 'computer');
  assert.equal(app.record.winner, 1);
  assert.equal(app.storage.local.moves.length, 1);
  assert.deepEqual(app.storage.records, {});
  assert.deepEqual(app.storage.pending, []);
  button('replay-result');
  assert.equal(app.page, 'replay');
  button('back');
  assert.equal(app.page, 'result');
  button('rematch-result');
  assert.equal(app.currentGame().turn, 1);
  assert.equal(app.currentGame().difficulty, 'hard');
  button('back');
  assert.equal(app.page, 'computer');
  assert.equal(app.computerTurn, null);

  app.go('home');
  app.record = rules.createGame('game-replay123', 'remote', 0, Date.now());
  for (const i of points) rules.place(app.record, app.record.turn, i, Date.now());
  app.recordPage('replay');
  button('replay-toggle');
  assert.equal(app.ply, 0);
  assert.ok(app.playback);
  assert.equal(app.view.buttons.some((hit) => hit.id === 'favorite'), false);
  app.go('home');
  assert.equal(app.playback, null);
});

async function waitForBothBoards(a, b, advance) {
  assert.equal(a.room.game.deadline, 0);
  await a.refresh();
  await b.refresh();
  assert.ok(b.room.game.started);
  advance(3000);
  await a.refresh();
  await b.refresh();
  await a.refresh();
  assert.equal(a.room.game.arrivals, undefined);
  assert.equal(b.room.game.arrivals, undefined);
}

test('paired clients invite, preselect, confirm a single 45s move, and rematch in the room', async (t) => {
  const { call, advance } = fixture();
  await pair(call);
  const clients = [];
  for (const uid of ['owner', 'guest']) {
    const { platform, events } = testPlatform();
    const app = new RoomApp(platform);
    events.hide();
    await new Promise((resolve) => setImmediate(resolve));
    app.visible = true;
    platform.cloud = { callFunction: async ({ data }) => ({ result: await call(uid, data.action, data) }) };
    platform.shareAppMessage = () => assert.fail('a paired game invite must stay in the room');
    await app.refresh();
    clients.push(app);
    t.after(() => events.hide());
  }
  const [owner, guest] = clients;
  await owner.invite('timed45');
  await guest.refresh();
  assert.ok(!guest.menu);
  assert.match(guest.homeInfo().detail, /45 秒/);
  await guest.homeInfo().action();
  await owner.refresh();
  assert.equal(owner.page, 'game');
  assert.equal(guest.page, 'game');
  await waitForBothBoards(owner, guest, advance);
  const first = clients[owner.room.game.turn];
  const second = clients[1 - owner.room.game.turn];
  const game = first.currentGame();
  assert.equal(game.series, null);
  assert.equal(game.deadline - game.started, 45000);
  second.tapBoard(42);
  second.tapBoard(42);
  assert.equal(second.selection, 42);
  assert.equal(second.currentGame().moves.length, 0);

  first.tapBoard(112);
  const submitting = first.tapBoard(112);
  assert.equal(first.pendingMove.i, 112);
  assert.equal(first.currentGame().moves.length, 0);
  await submitting;
  await second.refresh();
  assert.equal(second.selection, 42);
  await second.tapBoard(42);
  assert.equal(second.currentGame().moves.length, 2);
  assert.equal(second.currentGame().moves[1].i, 42);
  assert.equal(second.currentGame().deadline - second.room.now, 45000);

  second.tapBoard(43);
  await first.refresh();
  first.tapBoard(43);
  await first.tapBoard(43);
  await second.refresh();
  assert.equal(second.selection, -1);
  await second.act('resign', { game: game.id });
  await first.refresh();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(first.page, 'result');
  assert.equal(second.page, 'result');
  assert.equal(first.room.seriesWait, null);
  await first.rematch();
  await second.refresh();
  assert.equal(first.page, 'result');
  assert.equal(second.page, 'result');
  assert.equal(second.room.offer, null);
  assert.equal(second.menu, null);
  assert.equal(first.readinessText(first.room.nextRound), '你已准备，等' + first.partnerName + '确认');
  assert.equal(second.readinessText(second.room.nextRound), second.partnerName + '已准备，等你确认');
  await first.rematch();
  assert.equal(first.room.nextRound.ready[first.room.seat], true);
  await first.setReady(first.room.nextRound, false);
  await second.refresh();
  assert.deepEqual(second.room.nextRound.ready, [false, false]);
  await first.rematch();
  second.go('home');
  await second.refresh();
  assert.equal(second.homeInfo().label, '再来一局');
  await second.homeInfo().action();
  await first.refresh();
  assert.equal(first.page, 'game');
  assert.equal(second.page, 'game');
  assert.notEqual(first.currentGame().id, game.id);
  assert.equal(first.currentGame().black, 1 - game.black);
  await second.rest(null, second.currentGame().id);
  await first.refresh();
  assert.equal(first.page, 'home');
  assert.equal(second.page, 'home');
  assert.equal(first.preferredMode, 'timed45');
  const history = (await call('owner', 'history')).history;
  assert.equal(history.stats.total, 1);
  assert.equal(history.items[0].mode, 'timed45');
});

test('rejected move clears optimistic stone, and audio preferences survive backgrounding', async (t) => {
  const { platform, events, storage } = testPlatform();
  const tracks = [];
  platform.createInnerAudioContext = () => {
    const track = { plays: 0, play() { this.plays++; }, stop() {}, pause() { this.paused = true; } };
    tracks.push(track);
    return track;
  };
  const app = new RoomApp(platform);
  events.hide();
  await new Promise((resolve) => setImmediate(resolve));
  t.after(() => events.hide());
  app.visible = true;
  const game = rules.createGame('game-remote123', 'remote', 0, Date.now(), null, [], 'timed45');
  app.room = { access: 'bound', seat: 0, names: ['甲', '乙'], game, seen: [Date.now(), 0], now: Date.now() };
  app.cloudError = '';
  assert.equal(app.presenceText(), '乙暂时不在线');
  platform.cloud = { callFunction: async ({ data }) => {
    if (data.action === 'move') throw Error('发送失败');
    return { result: app.room };
  } };
  app.resumeRemote();
  app.tapBoard(112);
  const move = app.tapBoard(112);
  assert.ok(app.pendingMove);
  await move;
  assert.equal(app.pendingMove, null);
  assert.deepEqual(game.moves, []);
  assert.equal(tracks[0].src, 'audio/stone.wav');
  assert.equal(tracks[0].plays, 1);
  app.toggleAudio('sound');
  app.playStone();
  assert.equal(tracks[0].plays, 1);
  app.toggleAudio('music');
  assert.equal(tracks[1].src, 'audio/room.mp3');
  assert.equal(tracks[1].loop, true);
  events.hide();
  assert.equal(tracks[1].paused, true);
  events.show();
  assert.equal(tracks[1].plays, 2);
  assert.equal(storage['five-for-you.room.v4'].sound, false);
  assert.equal(storage['five-for-you.room.v4'].music, true);
});

test('simultaneous readiness opens just one game; retries and stale confirmations cannot start another', async () => {
  const { call, advance, docs } = fixture();
  await pair(call);
  const { offer } = await call('owner', 'offer', { mode: 'blitz' });
  const { game } = await call('guest', 'accept', { offer: offer.id });
  await call('owner', 'resign', { game: game.id });
  const roomKey = (await call('owner', 'sync')).roomId;
  const old = JSON.parse(docs.get(roomKey));
  delete old.nextRound;
  docs.set(roomKey, JSON.stringify(old));
  const ready = { after: game.id, ready: true };
  const waiting = await call('owner', 'rematchReady', ready);
  assert.deepEqual(waiting.nextRound.ready, [true, false]);
  assert.equal((await call('owner', 'rematchReady', ready)).game, null);
  advance(43000);
  const guest = await call('guest', 'rematchReady', ready);
  assert.deepEqual(guest.nextRound.ready, [false, true]);
  await call('guest', 'rematchReady', { ...ready, ready: false });
  const [first, second] = await Promise.all(['guest', 'owner'].map((uid) => call(uid, 'rematchReady', ready)));
  assert.equal(first.game, null);
  const next = second.game;
  assert.equal(next.rematchOf, game.id);
  assert.equal(next.deadline - second.now, 10000);
  assert.equal(next.black, 1 - game.black);
  assert.equal((await call('guest', 'rematchReady', ready)).game.id, next.id);
  await call('guest', 'resign', { game: next.id });
  await assert.rejects(call('owner', 'rematchReady', ready), /棋室已更新/);
  assert.deepEqual((await call('guest', 'sync')).nextRound.ready, [false, false]);
});

test('two couples own separate rooms, names, offers, game records and identical local record IDs', async () => {
  const { call } = fixture();
  await pair(call, 'alice', 'bob', '可可');
  await pair(call, 'lin', 'chen', '阿月');
  const a = await call('alice', 'profile', { name: '小鹿' });
  const b = await call('bob', 'profile', { name: '小熊', seat: 0 });
  const c = await call('lin', 'sync', { roomId: a.roomId });
  assert.deepEqual(b.names, ['小鹿', '小熊']);
  assert.deepEqual(c.names, ['小熊', '阿月']);
  assert.notEqual(c.roomId, a.roomId);

  const { offer } = await call('bob', 'offer', { mode: 'blitz' });
  const foreign = await call('chen', 'sync', { roomId: a.roomId, offer: offer.id });
  assert.equal(foreign.offer, null);
  await assert.rejects(call('chen', 'accept', { offer: offer.id }), /失效/);
  const { game } = await call('alice', 'accept', { offer: offer.id });
  await call('bob', 'resign', { game: game.id });
  await assert.rejects(call('chen', 'record', { id: game.id }), /找不到/);
  assert.equal((await call('lin', 'history')).history.stats.total, 0);
  for (const [uid, black] of [['alice', 0], ['chen', 1]]) {
    const local = rules.createGame('local-identical', 'local', black, 1);
    for (const i of points) rules.place(local, local.turn, i, 2);
    await call(uid, 'pushLocal', { record: local });
  }
  assert.equal((await call('bob', 'record', { id: 'local-identical' })).record.black, 0);
  assert.equal((await call('lin', 'record', { id: 'local-identical' })).record.black, 1);
  assert.equal((await call('alice', 'history')).history.stats.total, 2);
});

test('pair cards admit one applicant, reject self or second bindings and recover after refusal and expiry', async () => {
  const { call, advance } = fixture();
  const { pairing: card } = await call('a', 'pairInvite');
  const { pairing: other } = await call('b', 'pairInvite');
  await assert.rejects(call('a', 'join', { code: card.code }), /另一半/);
  const [one, two] = await Promise.allSettled(['x', 'y'].map(uid => call(uid, 'join', { code: card.code, name: uid })));
  assert.equal(one.status, 'fulfilled');
  assert.equal(two.status, 'rejected');
  assert.equal((await call('x', 'join', { code: card.code })).pin, one.value.pin);
  await assert.rejects(call('x', 'join', { code: other.code }), /当前配对/);
  await call('a', 'pairApprove', { accept: false, pin: one.value.pin });
  assert.equal((await call('x', 'sync')).access, 'owner');
  const { pin } = await call('x', 'join', { code: other.code });
  await call('b', 'pairApprove', { accept: true, pin });
  assert.equal((await call('x', 'sync')).seat, 1);
  await assert.rejects(call('x', 'join', { code: card.code }), /已经/);
  await assert.rejects(call('y', 'join', { code: other.code }), /失效/);
  const { pairing: expiring } = await call('a', 'pairInvite');
  await call('y', 'join', { code: expiring.code });
  advance(30 * 60 * 1000);
  assert.equal((await call('y', 'sync')).access, 'owner');
  await assert.rejects(call('z', 'join', { code: expiring.code }), /失效/);
  await pair(call, 'y', 'z', '阿舟');
});

test('original home-v4 members keep their names and saved records; newcomers start in separate rooms', async () => {
  const { docs, call } = fixture();
  const game = rules.createGame('game-legacy123', 'remote', 1, 1);
  rules.finish(game, 0, '认输', 2);
  docs.set('home-v4', JSON.stringify({ owner: 'old-a', guest: 'old-b', names: ['原房主', '原伴侣'],
    revision: 200, seen: [0, 0], history: [rules.summarize(game)], lastBlack: 1, game: null }));
  docs.set('v4-' + game.id, JSON.stringify(game));
  const original = await call('old-b', 'sync');
  assert.equal(original.roomId, 'home-v4');
  assert.equal(original.seat, 1);
  assert.deepEqual(original.names, ['原房主', '原伴侣']);
  assert.equal((await call('old-a', 'record', { id: game.id })).record.id, game.id);
  assert.notEqual((await call('new-a', 'sync')).roomId, original.roomId);
  await pair(call, 'new-a', 'new-b');
  await assert.rejects(call('new-a', 'record', { id: game.id }), /找不到/);
});

test('a pairing card routes an unbound owner to join; offline game cards return the partner to the exact invitation', async (t) => {
  const { call, advance } = fixture();
  const cards = [];
  async function visit(uid) {
    const { platform, events } = testPlatform();
    const app = new RoomApp(platform);
    events.hide();
    await new Promise(resolve => setImmediate(resolve));
    app.visible = true;
    platform.cloud = { callFunction: async ({ data }) => ({ result: await call(uid, data.action, data) }) };
    platform.shareAppMessage = card => cards.push(card);
    await app.refresh();
    t.after(() => events.hide());
    return app;
  }
  const a = await visit('luna');
  const b = await visit('sol');
  await a.pairOwner();
  const query = Object.fromEntries(new URLSearchParams(cards.pop().query));
  b.captureEntry({ query });
  await b.refresh();
  assert.equal(b.page, 'pair');
  assert.equal(b.room.access, 'owner');
  b.wx.showModal = options => options.success({ confirm: true, content: '小太阳' });
  b.view.buttons.find(item => item.id === 'join-nickname').action();
  b.closeSheet(2);
  await b.view.buttons.find(item => item.id === 'pair-primary').action();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(b.room.access, 'waiting');
  await a.refresh();
  await a.act('pairApprove', { pin: b.room.pin, accept: true });
  await b.refresh();
  assert.equal(b.room.access, 'bound');
  assert.equal(b.names[1], '小太阳');

  advance(43000);
  await a.refresh();
  assert.equal(a.isPartnerHere(), false);
  await a.invite('timed45');
  assert.equal(cards.length, 1);
  assert.ok(a.homeInfo().invitation);
  await a.invite('timed45');
  await a.refresh();
  assert.equal(cards.length, 1);
  const card = Object.fromEntries(new URLSearchParams(cards.pop().query));
  assert.equal(card.offer, a.room.offer.id);
  const outsider = await visit('stranger');
  outsider.captureEntry({ query: card });
  await outsider.refresh();
  assert.equal(outsider.room.offer, null);
  assert.equal(outsider.menu, undefined);
  b.captureEntry({ query: card });
  await b.refresh();
  assert.equal(b.page, 'home');
  assert.match(b.homeInfo().detail, /45 秒/);
  await b.homeInfo().action();
  await a.refresh();
  assert.equal(a.currentGame().id, b.currentGame().id);
  assert.equal(a.isPartnerHere(), true);
  b.captureEntry({ query: card });
  await b.refresh();
  assert.equal(b.menu, null);
  assert.equal(b.page, 'game');
  await waitForBothBoards(a, b, advance);
  await b.act('resign', { game: b.currentGame().id });
  await a.refresh();
  await new Promise(resolve => setImmediate(resolve));
  advance(43000);
  await a.refresh();
  await a.rematch();
  assert.equal(a.homeInfo().label, '发到微信');
  await a.homeInfo().action();
  const reminder = Object.fromEntries(new URLSearchParams(cards.pop().query));
  assert.equal(reminder.round, a.room.nextRound.after);
  b.captureEntry({ query: reminder });
  await b.refresh();
  assert.equal(b.page, 'home');
  await b.homeInfo().action();
  await a.refresh();
  assert.equal(a.currentGame().id, b.currentGame().id);
});

test('backgrounding hides presence and a delayed old background message cannot hide a resumed player', async () => {
  const { call } = fixture();
  await pair(call, 'river', 'moon');
  const active = await call('moon', 'sync', { foreground: true });
  const left = { roomId: active.roomId, seen: active.seen[1] };
  await call('moon', 'away', left);
  assert.equal((await call('river', 'sync')).seen[1], 0);
  const resumed = await call('moon', 'sync', { foreground: true });
  assert.ok(resumed.seen[1] > left.seen);
  await call('moon', 'away', left);
  assert.equal((await call('river', 'sync')).seen[1], resumed.seen[1]);
});

test('new couples see consistent seat names and keep the same packaged portraits after renaming', async (t) => {
  const { call } = fixture();
  assert.deepEqual((await call('new-player', 'sync')).names, ['小熊', '小兔']);
  await pair(call, 'new-player', 'partner', '');
  const { platform, events } = testPlatform();
  const images = [];
  platform.createImage = () => {
    const image = {};
    images.push(image);
    return image;
  };
  const context = platform.createCanvas().getContext('2d');
  const drawn = [];
  context.drawImage = image => drawn.push(image);
  const app = new RoomApp(platform);
  t.after(() => events.hide());
  assert.deepEqual(app.names, ['小熊', '小兔']);
  app.room = await call('partner', 'sync');
  assert.deepEqual(app.names, ['小熊', '小兔']);
  const portraits = images.slice(0, 2);
  assert.deepEqual(portraits.map(image => image.src), ['images/bear.jpg', 'images/rabbit.jpg']);
  const config = require('../project.config.json');
  for (const image of images) {
    assert.ok(!config.packOptions.ignore.some(rule => rule.value === image.src));
    image.onload();
  }
  assert.deepEqual(drawn.slice(-2), portraits);
  app.room = await call('partner', 'profile', { name: '小叶' });
  drawn.length = 0;
  app.redraw();
  assert.deepEqual(app.names, ['小熊', '小叶']);
  assert.deepEqual((await call('new-player', 'sync')).names, ['小熊', '小叶']);
  assert.deepEqual(drawn.filter(image => portraits.includes(image)), portraits);
});

test('stored generic seat labels show as 小熊 and 小兔 from both the cloud and the client', async (t) => {
  const { docs, call } = fixture();
  await call('labelled', 'sync');
  const [id, payload] = [...docs].find(([, value]) => JSON.parse(value).owner === 'labelled');
  docs.set(id, JSON.stringify({ ...JSON.parse(payload), nicknameVersion: undefined, nicknames: ['棋友一', '棋友二'] }));
  assert.deepEqual((await call('labelled', 'sync')).names, ['小熊', '小兔']);
  const { platform, events } = testPlatform();
  const app = new RoomApp(platform);
  t.after(() => events.hide());
  app.room = { access: 'bound', seat: 1, names: ['棋友一', '棋友二'] };
  assert.deepEqual(app.names, ['小熊', '小兔']);
});

test('matching invitations share one table and fast clocks wait for two foreground boards', async () => {
  const { call, advance } = fixture();
  await pair(call);
  const invite = { mode: 'blitz', tableFlow: true };
  const [a, b] = await Promise.all([call('owner', 'offer', invite), call('guest', 'offer', invite)]);
  assert.equal(b.game.offerId, a.offer.id);
  const board = b.game.id;
  const atBoard = uid => call(uid, 'sync', { board });
  await atBoard('guest');
  advance(60000);
  assert.equal((await call('owner', 'sync')).game.deadline, 0);
  assert.equal((await atBoard('owner')).game.started, 0);
  let ready = await atBoard('guest');
  assert.ok(ready.game.started > ready.now);
  await assert.rejects(call('owner', 'move', { game: board, ply: 0, i: 112 }), /双方入座/);
  await call('guest', 'away', { roomId: ready.roomId, seen: ready.seen[1] });
  advance(3500);
  assert.equal((await atBoard('owner')).game.started, 0);
  ready = await atBoard('guest');
  assert.equal(ready.game.started - ready.now, 3000);
  advance(3001);
  assert.equal((await atBoard('owner')).game.deadline, 0);
  const active = await atBoard('guest');
  assert.equal(active.lastMode, 'blitz');
  assert.equal(active.game.deadline - active.now, 10000);
  assert.equal(active.game.arrivals, undefined);
  await assert.rejects(call('owner', 'rest', { game: board }), /棋室已更新/);
});

test('different time limits require acceptance and resting leaves no unplayed record or reusable offer', async () => {
  const { call } = fixture();
  await pair(call);
  const a = await call('owner', 'offer', { mode: 'classic', tableFlow: true });
  const b = await call('guest', 'offer', { mode: 'blitz', tableFlow: true });
  assert.equal(b.game, null);
  assert.deepEqual(a.offer, b.offer);
  const accepted = await call('guest', 'accept', { offer: b.offer.id, tableFlow: true });
  const idle = await call('owner', 'rest', { game: accepted.game.id });
  assert.equal(idle.game, null);
  assert.equal(idle.nextRound, null);
  assert.equal((await call('guest', 'history')).history.stats.total, 0);
  await assert.rejects(call('guest', 'accept', { offer: b.offer.id, tableFlow: true }), /失效/);
});

test('revoking a pairing card releases the pending guest and invalidates forwarded copies', async () => {
  const { call } = fixture();
  const { pairing } = await call('owner', 'sync');
  await call('guest', 'join', { code: pairing.code });
  await call('owner', 'pairCancel', { code: pairing.code });
  const oldCard = await call('guest', 'sync', { pairCode: pairing.code });
  assert.equal(oldCard.access, 'owner');
  assert.equal(oldCard.pairPreview.expired, true);
  await assert.rejects(call('guest', 'join', { code: pairing.code }), /失效/);
  const fresh = await call('owner', 'sync');
  assert.notEqual(fresh.pairing.code, pairing.code);
  assert.equal(fresh.applicant, null);
});

test('migrates original room names once, keeping later explicit choices and other couples’ nicknames', async () => {
  const { docs, call } = fixture();
  docs.set('home-v4', JSON.stringify({ owner: 'original', guest: 'partner', nicknames: ['赛赛', '濛濛'],
    seen: [0, 0], history: [], revision: 0 }));
  assert.deepEqual((await call('original', 'sync')).names, ['小熊', '小兔']);
  assert.deepEqual((await call('partner', 'sync')).names, ['小熊', '小兔']);
  await call('original', 'profile', { name: '赛赛' });
  assert.deepEqual((await call('partner', 'sync')).names, ['赛赛', '小兔']);
  await pair(call, 'other', 'someone', '宝宝');
  assert.deepEqual((await call('other', 'sync')).nicknames, ['', '宝宝']);
});

test('archive shows my results in chronological order and opens the selected replay', t => {
  const { platform, events } = testPlatform();
  const app = new RoomApp(platform);
  t.after(() => events.hide());
  const labels = [];
  app.view.ctx.fillText = value => labels.push(value);
  app.page = 'archive';
  app.room = { access: 'bound', seat: 1, nicknames: ['阿月', ''] };
  const ended = Date.now();
  const row = { ended, source: 'remote', mode: 'blitz', reason: '超时', count: 32 };
  app.history = { stats: { total: 3, draws: 1, wins: [1, 1] }, items: [
    { ...row, id: 'new', winner: 1 }, { ...row, id: 'middle', winner: null },
    { ...row, id: 'practice', source: 'practice', winner: 1 }, { ...row, id: 'old', winner: 0 },
  ] };
  app.redraw();
  assert.deepEqual(app.view.buttons.filter(hit => hit.id.startsWith('recent-')).map(hit => hit.id),
    ['recent-old', 'recent-new']);
  assert.ok(labels.includes('阿月'));
  assert.ok(labels.includes('小兔'));
  assert.deepEqual(labels.slice(labels.indexOf('从早到晚') + 1, labels.indexOf('对局记录')), ['负', '胜']);
  let opened;
  app.openRecord = (id, page) => { opened = [id, page]; };
  app.view.buttons.find(hit => hit.id === 'recent-old').action();
  assert.deepEqual(opened, ['old', 'replay']);
  app.archiveMode = 'practice';
  app.history = { stats: { total: 0, draws: 0, wins: [0, 0] }, items: [{ ...row, id: 'practice', source: 'practice', winner: 1 }] };
  labels.length = 0;
  app.redraw();
  assert.ok(!labels.includes('胜负局数'));
  assert.ok(app.view.buttons.some(hit => hit.id === 'record-practice'));
});

test('declining an incoming offer responds before the cloud reply and recovers the authoritative state', async t => {
  const { platform, events } = testPlatform();
  const app = new RoomApp(platform);
  events.hide();
  await new Promise(resolve => setImmediate(resolve));
  app.visible = true;
  t.after(() => events.hide());
  const now = Date.now();
  const room = { roomId: 'r1', access: 'bound', seat: 0, seen: [now, now], now, revision: 8,
    offer: { id: 'a1', by: 1, mode: 'classic' } };
  app.room = room;
  let reply;
  platform.cloud = { callFunction: ({ data }) => data.action === 'decline'
    ? new Promise(resolve => { reply = resolve; }) : Promise.resolve({ result: room }) };
  const cancel = app.homeInfo().secondary[1]();
  assert.ok(app.homeInfo().ready);
  assert.ok(app.busy);
  reply({ result: { error: '未收到确认' } });
  await cancel;
  assert.equal(app.homeInfo().secondary[0], '晚点玩');
  const retry = app.homeInfo().secondary[1]();
  reply({ result: { ...room, revision: 9, offer: null } });
  await retry;
  assert.equal(app.page, 'home');
  assert.equal(app.room.access, 'bound');
  assert.ok(app.homeInfo().ready);
});

test('one clock for both seats and light hardware feedback only on device', t => {
  for (const device of ['ios', 'devtools']) {
    const { platform, events } = testPlatform();
    platform.getDeviceInfo = () => ({ platform: device });
    const pulses = [];
    platform.vibrateShort = options => pulses.push(options.type);
    const app = new RoomApp(platform);
    t.after(() => events.hide());
    app.startLocal('blitz');
    const game = app.currentGame();
    const text = [];
    app.view.ctx.fillText = value => text.push(value);
    for (const turn of [0, 1]) {
      game.turn = turn;
      text.length = 0;
      app.redraw();
      assert.ok(!text.includes('本手剩余 / 秒'));
      assert.equal(text.filter(s => s === '10').length, 1);
    }
    app.tapBoard(112);
    assert.equal(pulses.length, 0);
    app.tapBoard(112);
    assert.deepEqual(pulses, device === 'ios' ? ['light'] : []);
  }
});

test('each person can choose either suggested name independently or keep their current nickname', async t => {
  const { platform, events } = testPlatform();
  const app = new RoomApp(platform);
  t.after(() => events.hide());
  app.editJoinName();
  app.closeSheet(1);
  assert.equal(app.joinName, '小兔');
  app.editJoinName();
  app.closeSheet();
  assert.equal(app.joinName, '小兔');
  app.room = { access: 'bound', seat: 1, nicknames: ['小兔', ''] };
  let saved;
  app.act = (action, args) => { saved = [action, args]; };
  app.editName();
  app.closeSheet(0);
  assert.deepEqual(saved, ['profile', { name: '小熊' }]);
});

test('choosing the rabbit seat as inviter gives the unnamed guest the bear name throughout pairing', async () => {
  const { call } = fixture();
  await call('a', 'profile', { name: '小兔' });
  const { pairing } = await call('a', 'sync');
  const guest = await call('b', 'join', { code: pairing.code });
  assert.deepEqual(guest.names, ['小兔', '小熊']);
  assert.deepEqual((await call('b', 'sync')).names, guest.names);
  const owner = await call('a', 'sync');
  assert.equal(owner.applicant.name, '小熊');
  await call('a', 'pairApprove', { pin: guest.pin, accept: true });
  assert.deepEqual((await call('b', 'sync')).names, guest.names);
});

test('archive swipes move the list and replay dragging seeks without resuming playback', t => {
  const { platform, events } = testPlatform();
  const app = new RoomApp(platform);
  t.after(() => events.hide());
  const at = (x, y) => ({ clientX: x, clientY: y });
  app.page = 'archive';
  const ended = Date.now();
  app.history.items = Array.from({ length: 24 }, (_, i) => ({
    id: 'r' + i, source: 'remote', mode: 'classic', ended, winner: 0, count: 12,
  }));
  app.redraw();
  const y = app.view.scrollView.bottom - 8;
  events.start({ touches: [at(100, y)] });
  events.move({ changedTouches: [at(100, y - 90)] });
  assert.equal(app.scroll.archive, 90);
  events.end({ changedTouches: [at(100, y - 130)] });
  assert.equal(app.scroll.archive, 130);
  assert.equal(app.page, 'archive');

  app.record = rules.createGame('replay-test', 'local', 0, ended);
  app.record.moves = Array.from({ length: 12 }, (_, i) => ({ i, color: i % 2 + 1 }));
  app.recordPage('replay');
  app.toggleReplay();
  const track = app.view.buttons.find(hit => hit.id === 'replay-track');
  const slider = fraction => at(track.x + track.w * fraction, track.y + track.h / 2);
  events.start({ touches: [slider(.5)] });
  assert.equal(app.ply, 6);
  assert.equal(app.playback, null);
  events.move({ touches: [slider(.25)] });
  assert.equal(app.ply, 3);
  events.end({ changedTouches: [slider(1.2)] });
  assert.equal(app.ply, 12);
});

test('two simultaneous play taps keep a single invitation until the recipient explicitly agrees', async () => {
  const { call } = fixture();
  await pair(call);
  const offer = { mode: 'blitz', tableFlow: true, requireAcceptance: true };
  const [first, second] = await Promise.all([call('owner', 'offer', offer), call('guest', 'offer', offer)]);
  assert.equal(first.offer.id, second.offer.id);
  assert.equal(second.game, null);
  const recipient = first.offer.by === 0 ? 'guest' : 'owner';
  const accepted = await call(recipient, 'accept', { offer: first.offer.id, tableFlow: true });
  assert.equal(accepted.game.offerId, first.offer.id);
});

test('waiting player can practise, gets one partner arrival notice and chooses when to enter the table', async t => {
  const { platform, events } = testPlatform();
  const app = new RoomApp(platform);
  events.hide();
  await new Promise(resolve => setImmediate(resolve));
  app.visible = true;
  t.after(() => events.hide());
  const now = Date.now();
  let room = { roomId: 'couple', access: 'bound', seat: 0, nicknames: ['', '团团'], now,
    seen: [now, 0], revision: 1, offer: { id: 'invite', mode: 'classic', by: 0 } };
  app.room = room;
  app.redraw();
  app.view.buttons.find(hit => hit.id === 'computer').action();
  app.view.buttons.find(hit => hit.id === 'computer-easy').action();
  const practice = app.currentGame();
  const notices = [];
  platform.showToast = options => notices.push(options.title);
  platform.cloud = { callFunction: async () => ({ result: room }) };
  room = { ...room, seen: [now, now], revision: 2 };
  await app.refresh();
  await app.refresh();
  assert.deepEqual(notices, ['你的团团上线啦 ♡']);
  const game = rules.createGame('new-table', 'remote', 0, now);
  room = { ...room, revision: 3, game: { ...game, arrivals: [0, now], offerId: 'invite' }, offer: null };
  await app.refresh();
  assert.equal(app.currentGame(), practice);
  const join = app.view.buttons.find(hit => hit.id === 'join-new-table');
  platform.showModal = options => options.success({ confirm: false });
  join.action();
  assert.equal(app.currentGame(), practice);
  platform.showModal = options => options.success({ confirm: true });
  join.action();
  assert.equal(app.currentGame().id, 'new-table');
});

test('an invitation leaves home actions available and a backgrounded sender returns to an explicit join', async t => {
  const { platform, events } = testPlatform();
  const app = new RoomApp(platform);
  t.after(() => events.hide());
  const { call } = fixture();
  await pair(call);
  platform.cloud = { callFunction: async ({ data }) => ({ result: await call('owner', data.action, data) }) };
  await new Promise(resolve => setImmediate(resolve));
  await app.refresh();
  await call('guest', 'sync', { foreground: true });
  await app.invite('blitz');
  const offer = app.room.offer;
  const buttons = app.view.buttons.map(b => b.id);
  for (const id of ['settings', 'tab-archive', 'computer', 'resume-local', 'invite-more']) assert.ok(buttons.includes(id), id);
  events.hide();
  await call('guest', 'accept', { offer: offer.id, tableFlow: true });
  app.visible = true;
  await app.refresh();
  assert.equal(app.page, 'home');
  assert.ok(app.room.game.arrivals);
  app.view.buttons.find(b => b.id === 'join-table').action();
  assert.equal(app.page, 'game');
  app.leaveTable();
  assert.equal(app.page, 'home');
  assert.ok((await call('guest', 'sync')).game.arrivals);
});

test('declining, ending and expiring invitations leave old cards unusable', async () => {
  const { call, advance } = fixture();
  await pair(call);
  for (const disposition of ['decline', 'cancel', 'expire']) {
    const { offer } = await call('owner', 'offer', { mode: 'classic', tableFlow: true });
    if (disposition === 'expire') advance(31 * 60000);
    else await call(disposition === 'cancel' ? 'owner' : 'guest', disposition, { offer: offer.id });
    const room = await call('owner', 'sync');
    assert.equal(room.offer, null);
    assert.equal(room.declinedOffer === offer.id, disposition === 'decline');
    await assert.rejects(call('guest', 'accept', { offer: offer.id, tableFlow: true }));
  }
});

test('either seat can leave, reuse the incoming invitation and reject stale room actions', async () => {
  for (const mainIsOwner of [true, false]) {
    const { call } = fixture();
    await pair(call, mainIsOwner ? 'main' : 'partner', mainIsOwner ? 'partner' : 'main');
    await call('partner', 'profile', { name: '小月' });
    const previous = await call('main', 'profile', { name: '小海' });
    await call('partner', 'offer', { mode: 'classic' });
    const { pairing } = await call('alt', 'sync');
    const preview = await call('main', 'sync', { pairCode: pairing.code });
    assert.equal(preview.pairPreview.blocked, true);
    assert.equal((await call('alt', 'sync')).pairing.blocked, true);
    await assert.rejects(call('main', 'join', { code: pairing.code }), /已经.*配对/);
    const mine = await call('main', 'unbind', { expectedRoom: previous.roomId });
    const theirs = await call('partner', 'sync');
    assert.equal(mine.access, 'owner');
    assert.equal(theirs.access, 'owner');
    assert.equal(mine.names[0], '小海');
    assert.equal(theirs.names[0], '小月');
    assert.equal(new Set([mine.roomId, theirs.roomId, previous.roomId]).size, 3);
    const waiting = await call('main', 'join', { code: pairing.code });
    const next = await call('alt', 'pairApprove', { pin: waiting.pin, accept: true });
    assert.equal(next.names[1], '小海');
    assert.equal(next.offer, null);
    await assert.rejects(call('main', 'unbind', { expectedRoom: previous.roomId }), /棋室已变更/);
    assert.equal((await call('main', 'sync')).roomId, next.roomId);
  }
});

test('nickname selection updates the rendered pair preview and persists after approval', async t => {
  const { call } = fixture();
  const { pairing } = await call('host', 'sync');
  const { platform, events } = testPlatform();
  const app = new RoomApp(platform);
  t.after(() => events.hide());
  await Promise.resolve();
  platform.cloud = { callFunction: async ({ data }) => ({ result: await call('visitor', data.action, data) }) };
  app.captureEntry({ query: { pair: pairing.code } });
  await app.refresh();
  app.editJoinName();
  const labels = [];
  app.view.ctx.fillText = text => labels.push(text);
  app.closeSheet(0);
  assert.equal(app.page, 'pair');
  assert.ok(labels.includes('小熊'));
  assert.ok(labels.includes('小兔'));
  await app.pairGuest();
  const host = await call('host', 'sync');
  await call('host', 'pairApprove', { pin: host.applicant.pin, accept: true });
  await app.refresh();
  assert.deepEqual(app.names, ['小兔', '小熊']);
  app.editName();
  await app.closeSheet(1);
  assert.deepEqual(app.names, ['小熊', '小兔']);
  assert.deepEqual((await call('host', 'sync')).names, app.names);
});

test('blocked invitation survives unbinding and cancellation leaves the existing pair intact', async t => {
  const { call } = fixture();
  await pair(call, 'partner', 'main');
  const { pairing } = await call('alt', 'sync');
  const { platform, events } = testPlatform();
  const app = new RoomApp(platform);
  t.after(() => events.hide());
  await Promise.resolve();
  platform.cloud = { callFunction: async ({ data }) => ({ result: await call('main', data.action, data) }) };
  app.captureEntry({ query: { pair: pairing.code } });
  await app.refresh();
  assert.equal(app.page, 'pair');
  const old = app.room.roomId;
  platform.showModal = options => options.success({ confirm: false });
  app.confirmUnbind();
  assert.equal((await call('main', 'sync')).roomId, old);
  let confirmed;
  app.modal = (_title, _detail, action) => { confirmed = action(); };
  app.confirmUnbind();
  await confirmed;
  assert.equal(app.page, 'pair');
  assert.equal(app.room.access, 'owner');
  assert.equal(app.entry.pair, pairing.code);
  assert.ok(app.room.pairPreview.inviter);
  await app.pairGuest();
  assert.equal(app.room.access, 'waiting');
});
