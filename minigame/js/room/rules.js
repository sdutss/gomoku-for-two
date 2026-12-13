const SIZE = 15;
const modes = [
  { id: 'classic', name: '经典对弈', seconds: 30, detail: '每手 30 秒' },
  { id: 'blitz', name: '闪电棋', seconds: 10, detail: '每手 10 秒' },
  { id: 'timed45', name: '从容对弈', seconds: 45, detail: '每手 45 秒' },
  { id: 'slow', name: '不限时', seconds: 0, detail: '随时回来接着下' },
];
const legacySeries = { id: 'series', name: '三局两胜', seconds: 45 };
const modeFor = (id) => id === 'series' ? legacySeries : modes.find((mode) => mode.id === id) || modes[3];
const EMPTY = Array(SIZE * SIZE).fill(0);
const point = (x, y) => y * SIZE + x;
const valid = (i) => Number.isInteger(i) && i >= 0 && i < EMPTY.length;

function requireRule(condition, message = '当前状态已变化，请重试') {
  if (!condition) throw Object.assign(new Error(message), { code: 'ROOM_RULE' });
}

function winningLine(board, i) {
  if (!board[i]) return [];
  for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
    const before = [];
    const after = [];
    for (const [sign, side] of [[-1, before], [1, after]]) {
      let x = i % SIZE + dx * sign;
      let y = Math.floor(i / SIZE) + dy * sign;
      while (x >= 0 && x < SIZE && y >= 0 && y < SIZE && board[point(x, y)] === board[i]) {
        side.push(point(x, y));
        x += dx * sign;
        y += dy * sign;
      }
    }
    if (before.length + 1 + after.length >= 5) return [...before.reverse(), i, ...after];
  }
  return [];
}

function boardAt(moves, ply = moves.length) {
  const board = EMPTY.slice();
  for (const { i, color } of moves.slice(0, ply)) board[i] = color;
  return board;
}

function createGame(id, source, black, now, origin = null, prefix = [], mode = 'slow', previous = null) {
  const format = modeFor(mode);
  const series = mode === 'series' ? {
    id: previous ? previous.id : id, number: previous ? previous.number + 1 : 1,
    wins: previous ? previous.wins.slice() : [0, 0], done: false,
  } : null;
  return {
    id, source, black, origin, moves: prefix.slice(), startPly: prefix.length, started: now,
    turn: prefix.length % 2 === 0 ? black : 1 - black,
    ended: 0, winner: null, reason: '', line: [], draw: null,
    picks: [null, null], saved: null, mode: format.id, series,
    deadline: format.seconds ? now + format.seconds * 1000 : 0,
  };
}

function finish(game, winner, reason, now) {
  requireRule(!game.ended, '棋局已结束');
  game.winner = winner;
  game.reason = reason;
  game.ended = now;
  game.draw = null;
  if (game.series && winner !== null) {
    game.series.wins[winner]++;
    game.series.done = game.series.wins[winner] === 2;
  }
}

function expire(game, now) {
  if (!game || game.ended || !game.deadline || now < game.deadline) return false;
  finish(game, 1 - game.turn, '超时', game.deadline);
  return true;
}

function place(game, actor, i, now) {
  requireRule(!game.ended && game.turn === actor, '还没轮到你落子');
  requireRule(!game.deadline || now < game.deadline, '本手已超时');
  const board = boardAt(game.moves);
  requireRule(valid(i) && !board[i], '请选空的交叉点');
  const color = actor === game.black ? 1 : 2;
  game.moves.push({ i, color });
  board[i] = color;
  game.line = winningLine(board, i);
  if (game.line.length) finish(game, actor, '连五', now);
  else if (game.moves.length === board.length) finish(game, null, '满盘', now);
  else {
    game.draw = null;
    game.turn = 1 - actor;
    const seconds = modeFor(game.mode).seconds;
    game.deadline = seconds ? now + seconds * 1000 : 0;
  }
  return game;
}

function resultAction(game, actor, action, now) {
  requireRule(game && !game.ended, '棋局已结束');
  if (action === 'resign') finish(game, 1 - actor, '认输', now);
  else if (action === 'draw') {
    requireRule(game.draw === null, '已有待回应的和棋请求');
    game.draw = actor;
  } else {
    requireRule(game.draw === 1 - actor, '当前没有待回应的和棋请求');
    if (action === 'acceptDraw') finish(game, null, '双方和棋', now);
    else game.draw = null;
  }
  return game;
}

function summarize(game) {
  const { id, source, black, ended, winner, reason, moves, picks, saved } = game;
  return { id, source, black, ended, winner, reason, count: moves.length, mode: modeFor(game.mode).id,
    revealed: picks.every((pick) => pick !== null), saved: saved !== null };
}

function visibleGame(game, actor) {
  return {
    ...game,
    picks: game.picks.every((pick) => pick !== null)
      ? game.picks.slice() : game.picks.map((pick, seat) => seat === actor ? pick : null),
    otherPicked: game.picks[1 - actor] !== null,
  };
}

const templates = [
  {
    black: [[5, 7], [6, 7], [8, 7], [7, 5], [7, 6], [7, 8]],
    white: [[4, 7], [7, 4], [5, 5], [8, 9], [10, 6]],
    first: [7, 7], hint: '找一个横线和竖线共用的交叉点。',
  },
  {
    black: [[12, 7], [7, 5], [7, 6], [7, 8], [4, 6], [5, 9]],
    white: [[8, 7], [9, 7], [10, 7], [11, 7], [6, 5]],
    first: [7, 7], hint: '先挡住白棋的四连，看这一手还能连起什么。',
  },
  {
    black: [[5, 5], [6, 6], [8, 8], [5, 9], [6, 8], [8, 6]],
    white: [[4, 4], [9, 5], [6, 9], [8, 10], [9, 7]],
    first: [7, 7], hint: '沿两条对角线分别看看，哪一格能同时帮到它们？',
  },
];

const puzzleNames = ['两条路', '先守一手', '斜线交会', '换个方向', '解围之后', '对角合力'];
const puzzles = puzzleNames.map((name, id) => {
  const template = templates[id % templates.length];
  const map = id < 3 ? ([x, y]) => point(x, y) : ([x, y]) => point(13 - y, x + 1);
  return {
    id, name, hint: id < 3 ? template.hint : [
      '找横线和竖线共有的一格。', '先看看白棋下一步能否连五。', '试试两条斜线共用的落点。',
    ][id - 3],
    seed: [...template.black.map((xy) => ({ i: map(xy), color: 1 })),
      ...template.white.map((xy) => ({ i: map(xy), color: 2 }))],
    first: map(template.first),
  };
});

function immediateWins(board, color) {
  const wins = [];
  for (let i = 0; i < board.length; i++) {
    if (board[i]) continue;
    board[i] = color;
    if (winningLine(board, i).length) wins.push(i);
    board[i] = 0;
  }
  return wins;
}

function createPuzzle(id, puzzleId, by) {
  requireRule(puzzles[puzzleId], '找不到这道残局');
  return { id, puzzleId, by, turn: by, moves: [], status: 'playing', line: [] };
}

function solveMove(attempt, actor, i) {
  requireRule(attempt.status === 'playing' && attempt.turn === actor, '还没轮到你解题');
  const puzzle = puzzles[attempt.puzzleId];
  const board = boardAt([...puzzle.seed, ...attempt.moves]);
  requireRule(valid(i) && !board[i], '请选空的交叉点');
  board[i] = 1;
  attempt.moves.push({ i, color: 1 });
  if (attempt.moves.length === 1) {
    const threats = immediateWins(board, 1);
    if (threats.length < 2 || immediateWins(board, 2).length) {
      attempt.status = 'retry';
      return attempt;
    }
    attempt.moves.push({ i: threats[0], color: 2 });
    attempt.turn = 1 - actor;
  } else {
    attempt.line = winningLine(board, i);
    attempt.status = attempt.line.length ? 'solved' : 'retry';
  }
  return attempt;
}

function validateLocalRecord(record, now) {
  requireRule(record && /^local-[a-z0-9-]{6,70}$/.test(record.id), '同屏棋局标识无效');
  requireRule(record.black === 0 || record.black === 1, '执子无效');
  requireRule(Array.isArray(record.moves) && record.moves.length <= EMPTY.length, '同屏棋谱无效');
  const ended = Number.isSafeInteger(record.ended) && record.ended > 0 && record.ended <= now
    ? record.ended : now;
  const game = createGame(record.id, 'local', record.black, ended);
  for (const move of record.moves) {
    requireRule(move && move.color === (game.turn === game.black ? 1 : 2), '同屏棋序无效');
    place(game, game.turn, move.i, ended);
  }
  if (!game.ended) {
    requireRule((record.reason === '认输' && (record.winner === 0 || record.winner === 1))
      || (record.reason === '超时' && modeFor(record.mode).seconds > 0 && record.winner === 1 - game.turn)
      || (record.reason === '双方和棋' && record.winner === null), '请先在本机结算');
    finish(game, record.winner, record.reason, ended);
  }
  game.mode = modeFor(record.mode).id;
  if (game.mode === 'series') {
    const s = record.series;
    requireRule(s && /^(local|game)-[a-z0-9-]{6,70}$/.test(s.id) && Number.isSafeInteger(s.number) && s.number >= 1
      && Array.isArray(s.wins) && s.wins.length === 2 && s.wins.every((wins) => Number.isInteger(wins) && wins >= 0 && wins <= 2), '系列赛记录无效');
    game.series = { id: s.id, number: s.number, wins: s.wins.slice(), done: s.wins.includes(2) };
  }
  return game;
}

module.exports = { SIZE, modes, modeFor, valid, requireRule, boardAt, winningLine, createGame, place, finish, expire,
  resultAction, summarize, visibleGame, puzzles, createPuzzle, solveMove, validateLocalRecord };
