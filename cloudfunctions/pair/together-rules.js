'use strict';
const { requireRule } = require('./rules');
// The nine-line board uses role 0 for black (or first partner) and 1 for white.
// act returns the same object for an illegal action. No time or storage I/O here.
const N = 9,
  L = N * N,
  letters = 'ABCDEFGHI',
  directions = [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1],
  ];
const row = (i) => Math.floor(i / N),
  col = (i) => i % N,
  loc = (i) => letters[col(i)] + (row(i) + 1);
const cell = (text) => letters.indexOf(text[0]) + (Number(text[1]) - 1) * N;
const inside = (x, y) => x >= 0 && x < N && y >= 0 && y < N;
const valid = (i) => Number.isInteger(i) && i >= 0 && i < L;
const open = (s, i) => valid(i) && s.board[i] === 0;
const free = (s) =>
  s.board.reduce((out, v, i) => {
    if (!v) out.push(i);
    return out;
  }, []);
// 1、2 是黑、白棋，3 是两边都能用的同心子。
function run(board, i, color, dx, dy) {
  const line = [i];
  for (const dir of [-1, 1]) {
    let x = col(i) + dx * dir,
      y = row(i) + dy * dir;
    while (inside(x, y) && board[y * N + x] & color) {
      if (dir < 0) line.unshift(y * N + x);
      else line.push(y * N + x);
      x += dx * dir;
      y += dy * dir;
    }
  }
  return line;
}
function five(board, i, color) {
  if (!valid(i) || !(board[i] & color)) return [];
  for (const [dx, dy] of directions) {
    const line = run(board, i, color, dx, dy);
    if (line.length >= 5) return line;
  }
  return [];
}
function fresh(mode, solo = false, seed = 31) {
  const stage = { join: 'row', sync: 'hide', offer: 'offer', tide: 'put' }[mode];
  return {
    mode,
    solo,
    seed,
    stage,
    n: 0,
    p: 0,
    lead: 0,
    board: Array(L).fill(0),
    band: -1,
    secret: -1,
    pair: [],
    order: [[], []],
    matches: 0,
    last: null,
    result: null,
  };
}
function outgoing(s, player = s.p) {
  return s.mode === 'tide' && s.order[player].length >= 8 ? s.order[player][0] : -1;
}
function allowed(s, i) {
  if (s.result || !valid(i)) return false;
  if (s.stage === 'row') return s.board.slice(row(i) * N, row(i) * N + N).includes(0);
  if (!open(s, i)) return false;
  if (s.stage === 'col') return row(i) === s.band;
  if (s.stage === 'choose') return s.pair.includes(i);
  return ['put', 'offer', 'hide', 'second'].includes(s.stage);
}
function copy(s) {
  return { ...s, board: s.board.slice(), order: s.order.map((q) => q.slice()) };
}
function settle(s, black = -1, white = -1) {
  const b = five(s.board, black, 1),
    w = five(s.board, white, 2);
  const why =
    b.length || w.length ? 'five' : !s.board.includes(0) ? 'full' : s.mode === 'tide' && s.n === 42 ? 'cap' : '';
  if (!why) return false;
  s.result = { winner: (b.length ? 1 : 0) + (w.length ? 2 : 0), why, lines: [b, w] };
  s.stage = 'done';
  s.secret = -1;
  s.pair = [];
  s.band = -1;
  return true;
}
function duelStone(s, i, p) {
  const gone = outgoing(s, p);
  if (gone !== -1) {
    s.board[gone] = 0;
    s.order[p].shift();
  }
  s.board[i] = p + 1;
  if (s.mode === 'tide') s.order[p].push(i);
  s.n++;
  s.last = { at: [i], actor: p, gone, skipped: s.pair.length ? s.pair.find((x) => x !== i) : -1 };
  s.pair = [];
  if (!settle(s, p === 0 ? i : -1, p === 1 ? i : -1)) {
    s.p = 1 - p;
    s.stage = s.mode === 'offer' && Math.floor(s.n / 2) % 2 === 0 ? 'offer' : 'put';
  }
  return s;
}
// 仅处理一步，不在两个已选点之间做中途胜负判定。
function step(state, action) {
  if (state.result) return state;
  const { type, i, j } = action;
  const s = copy(state);
  if (type === 'pass' && s.stage === 'pass') {
    s.stage = 'second';
    return s;
  }
  if (type === 'next' && s.stage === 'reveal') {
    s.lead = 1 - s.lead;
    s.p = s.solo ? 1 : s.lead;
    s.stage = 'hide';
    return s;
  }
  if (type !== 'pick' || !allowed(s, i)) return state;
  if (s.mode === 'bridge') return build(s, i);
  switch (s.stage) {
    case 'row':
      s.cue = action.cue === '攻' || action.cue === '守' ? action.cue : '';
      s.band = row(i);
      s.p = 1 - s.p;
      s.stage = 'col';
      return s;
    case 'col':
      s.board[i] = 1;
      s.cue = '';
      s.band = -1;
      s.n++;
      s.last = { at: [i], actor: 0 };
      if (!settle(s, i)) {
        s.stage = 'bird';
        s.p = 2;
      }
      return s;
    case 'hide':
      s.secret = i;
      s.p = 1 - s.p;
      s.stage = s.solo ? 'second' : 'pass';
      return s;
    case 'second': {
      const black = s.p === 0 ? i : s.secret,
        white = s.p === 1 ? i : s.secret;
      const same = white === black;
      s.board[black] = 1;
      s.board[white] = same ? 3 : 2;
      if (same) s.matches++;
      s.n++;
      s.last = { at: same ? [black] : [black, white], black, white, same };
      s.secret = -1;
      if (!settle(s, black, white)) s.stage = 'reveal';
      return s;
    }
    case 'offer':
      if (free(s).length === 1) return duelStone(s, i, s.p);
      if (!open(s, j) || i === j) return state;
      s.pair = [i, j];
      s.p = 1 - s.p;
      s.stage = 'choose';
      return s;
    case 'choose':
      return duelStone(s, i, 1 - s.p);
    case 'put':
      return duelStone(s, i, s.p);
    default:
      return state;
  }
}
function reply(s, i) {
  if (s.stage !== 'bird' || s.result || !open(s, i)) return s;
  const t = copy(s);
  t.board[i] = 2;
  t.last = { at: [s.last.at[0], i], actor: 1 };
  if (!settle(t, -1, i)) {
    t.lead = 1 - t.lead;
    t.p = t.lead;
    t.stage = 'row';
  }
  return t;
}
// 按线长、两端余地和拦截价值选点。只看本手，用种子在相近的走法中变化。
function power(board, i, color) {
  let n = 0;
  for (const [dx, dy] of directions) {
    const chain = run(board, i, color, dx, dy);
    if (chain.length >= 5) return 1000000;
    let air = 0;
    for (const dir of [-1, 1]) {
      const end = dir < 0 ? chain[0] : chain[chain.length - 1];
      const x = col(end) + dx * dir,
        y = row(end) + dy * dir;
      if (inside(x, y) && !board[y * N + x]) air++;
    }
    if (air) n += [0, 1, 10, 94, 1100][chain.length] * (air === 2 ? 2.2 : 1);
  }
  return n;
}
function jitter(s, i, k = 0) {
  let a = (s.seed ^ Math.imul(s.n + 1, 0x9e3779b1) ^ Math.imul(i + 1, 0x45d9f3b) ^ k) | 0;
  a = Math.imul(a ^ (a >>> 16), 0x7feb352d);
  a = Math.imul(a ^ (a >>> 15), 0x846ca68b);
  return ((a ^ (a >>> 16)) >>> 0) / 4294967296;
}
function rank(s, p, candidates = free(s)) {
  const a = s.board.slice(),
    b = s.board.slice(),
    ta = outgoing(s, p),
    tb = outgoing(s, 1 - p);
  if (ta >= 0) a[ta] = 0;
  if (tb >= 0) b[tb] = 0;
  return candidates
    .map((i) => {
      const own = power(a, i, p + 1),
        block = power(b, i, 2 - p);
      const value = own + 0.83 * block + 1.65 * (8 - Math.abs(row(i) - 4) - Math.abs(col(i) - 4));
      return {
        i,
        value: value * (0.9 + 0.2 * jitter(s, i)) + jitter(s, i, 71) * 4,
        win: own >= 1000000,
        block: block >= 1000000,
      };
    })
    .sort((a, b) => Number(b.win) - Number(a.win) || Number(b.block) - Number(a.block) || b.value - a.value);
}
function bot(s) {
  const { stage } = s,
    p = s.mode === 'join' ? (stage === 'bird' ? 1 : 0) : s.p;
  const choices =
    stage === 'col' ? free(s).filter((i) => row(i) === s.band) : stage === 'choose' ? s.pair : free(s);
  const r = rank(s, stage === 'choose' ? 1 - p : p, choices);
  if (stage === 'choose') return { type: 'pick', i: r[r.length - 1].i };
  if (stage === 'offer') return { type: 'pick', i: r[0].i, j: r[1] && r[1].i };
  let i = r[0].i;
  if (!r[0].win && !r[0].block && r.length >= 3) {
    const j = jitter(s, 29, 5);
    if (stage === 'bird') i = r[j < 0.46 ? 0 : j < 0.78 ? 1 : 2].i;
    if (stage === 'hide' && j > 0.65) i = r[1].i;
  }
  return { type: 'pick', i };
}
function auto(s, beforeMove) {
  if (s.mode === 'bridge') return s;
  while (!s.result) {
    if (s.stage === 'bird') {
      s = reply(s, bot(s).i);
      continue;
    }
    if (!s.solo || s.p !== 1 || s.stage === 'reveal') break;
    const t = step(s, bot(s));
    if (t === s) break;
    if (beforeMove && t.n > s.n) beforeMove(s);
    s = t;
  }
  return s;
}
function start(mode, solo, seed) {
  if (mode === 'bridge') return bridge(0, solo);
  const s = fresh(mode, solo, seed);
  if (solo && mode === 'sync') s.p = 1; // 电脑先锁定，轮到人类时，电脑不能再换点
  return auto(s);
}
function act(s, action, beforeMove) {
  const t = step(s, action);
  return t === s ? s : auto(t, beforeMove);
}

const bridges = [
  {
    name: '初见',
    limit: 1,
    hearts: 'E5',
    black: 'C5 D5 G5',
    white: 'E3 E6 E7',
    clue: '黑棋沿横线，白棋沿竖线。找两处空缺。',
  },
  {
    name: '两岸',
    limit: 1,
    hearts: 'C3 F6',
    black: 'B3 D3 E3 C6 D6 G6',
    white: 'C2 C4 D4 E5 H8',
    clue: '左上那颗金心能接上黑棋，白棋来得及吗？',
  },
  {
    name: '交错',
    limit: 2,
    hearts: 'C3 E5 G7',
    black: 'B3 E3 C5 G5 G8 B9',
    white: 'C1 C6 G3 C7 I7 B2',
    clue: '两条线不一定横平竖直。白棋可以从右上往左下走。',
  },
  {
    name: '斜阳',
    limit: 2,
    hearts: 'C6 E4 G5',
    black: 'E3 I7 A6 E6 C2 G8 A8',
    white: 'G3 G7 B3 F3 B5 D8 I6',
    clue: '试试先找白棋能连起来的那一列，再看黑棋的斜线。',
  },
  {
    name: '归舟',
    limit: 2,
    hearts: 'B4 E6 G3',
    black: 'B1 B5 C8 G4 E2 C5 H8',
    white: 'C4 G8 G1 G5 H7 H6 A3',
    clue: '别急着接上离你最近的那条线。让两种颜色在斜线上相遇。',
  },
];
function bridge(level, solo = false) {
  const def = bridges[level],
    s = fresh('bridge', solo);
  s.level = level;
  s.stage = 'put';
  s.hearts = def.hearts.split(' ').map(cell);
  s.hearts.forEach((i) => (s.board[i] = 4));
  for (const p of [1, 2])
    def[p === 1 ? 'black' : 'white']
      .split(' ')
      .map(cell)
      .forEach((i) => (s.board[i] = p));
  return s;
}
function ways(s, h, c) {
  const out = [];
  for (let d = 0; d < directions.length; d++) {
    const [dx, dy] = directions[d];
    for (let offset = 0; offset < 5; offset++) {
      const points = [],
        empty = [];
      for (let t = -offset; t < 5 - offset; t++) {
        const x = col(h) + dx * t,
          y = row(h) + dy * t,
          i = y * N + x;
        if (!inside(x, y) || (i !== h && s.board[i] && s.board[i] !== c)) break;
        if (s.board[i] === 0) empty.push(i);
        points.push(i);
      }
      if (points.length === 5) out.push({ d, points, empty });
    }
  }
  return out;
}
function bridgesAt(s, limit = 0) {
  const paths = [];
  for (const h of s.hearts) {
    const bk = ways(s, h, 1).filter((a) => a.empty.length <= limit);
    const wh = ways(s, h, 2).filter((a) => a.empty.length <= limit);
    for (const a of bk) for (const b of wh) if (a.d !== b.d) paths.push({ h, a, b });
  }
  return paths;
}
function build(s, i) {
  const color = s.p + 1,
    def = bridges[s.level];
  s.board[i] = color;
  s.n++;
  s.last = { actor: s.p, at: [i] };
  const win = bridgesAt(s)[0];
  if (win) {
    s.result = { why: 'bridge', winner: 3, heart: win.h, lines: [win.a.points, win.b.points] };
    s.stage = 'done';
  } else if (s.n >= 2 * def.limit) {
    s.result = { why: 'miss', winner: 0, lines: [[], []] };
    s.stage = 'done';
  } else s.p = 1 - s.p;
  return s;
}

const modes = [
  { id: 'bridge', name: '连心桥', label: '合作解题', goal: '各补几颗棋，让两条五连在金心相遇' },
  { id: 'join', name: '一横一竖', label: '并肩作战', goal: '你选行，TA 选列，共同对付白鹭' },
  { id: 'sync', name: '不约而同', label: '默契暗选', goal: '各自藏一手，同一个点会变成同心子' },
  { id: 'offer', name: '你出我选', label: '互相出题', goal: '给自己的棋选两个位置，让 TA 挑一个' },
  { id: 'tide', name: '八子流转', label: '轻松对弈', goal: '每人只留八颗，第九颗带走最早的一颗' },
];
const info = (kind) => modes.find((m) => m.id === kind);
const validLevel = (level) => Number.isInteger(level) && level >= 0 && level < bridges.length;

function create(id, kind, level, black, scope, seed, now) {
  requireRule(info(kind) && (kind !== 'bridge' || validLevel(level)), '请选择有效的玩法和关卡');
  const solo = scope === 'solo';
  const position = kind === 'bridge' ? bridge(level, solo) : start(kind, solo, seed);
  return {
    id,
    kind,
    scope,
    level: kind === 'bridge' ? level : 0,
    black,
    position,
    seq: 0,
    started: now,
    ended: 0,
    locked: [false, false],
    ready: [false, false],
    frames: [],
  };
}

function actor(game) {
  return game.position.p === 0 ? game.black : 1 - game.black;
}

function canChoose(game, seat) {
  if (!game || game.position.result) return false;
  if (game.scope !== 'remote') return true;
  if (seat !== 0 && seat !== 1) return false;
  return game.kind === 'sync' ? !game.locked[seat] : actor(game) === seat;
}

function needsPair(state) {
  return state.stage === 'offer' && free(state).length > 1;
}

function frame(state) {
  return {
    board: state.board.join(''),
    n: state.n,
    at: state.last ? state.last.at : [],
    gone: state.last && state.last.gone,
    matches: state.matches,
  };
}

// Store a compact frame only after stones have actually landed. Neither a private
// selection nor a queued row is a public replay position.
function advance(game, action, now) {
  const placed = [];
  const s = act(game.position, action, (previous) => {
    if (previous.n > game.position.n) placed.push(frame(previous));
  });
  requireRule(s !== game.position, '这里不能落子，请重新选择');
  const frames = s.n === game.position.n ? game.frames : game.frames.concat(placed, frame(s));
  return { ...game, position: s, frames, seq: game.seq + 1, ended: s.result ? now : 0 };
}

function suggest(level) {
  const s = bridge(level);
  const sol = bridgesAt(s, bridges[level].limit)[0];
  return { heart: loc(sol.h), black: sol.a.empty.map(loc), white: sol.b.empty.map(loc) };
}

function outcome(game, names) {
  const r = game.position.result;
  if (!r) return '';
  if (r.why === 'bridge') return game.scope === 'solo' ? '桥搭好了' : '你们搭好桥了';
  if (r.why === 'miss') return '再试另一种走法';
  if (!r.winner) return '这盘和棋';
  if (r.winner === 3) return '两个人一起赢了';
  if (game.kind === 'join') return r.winner === 1 ? '一起赢了白鹭' : '白鹭先连成了五子';
  const seat = r.winner === 1 ? game.black : 1 - game.black;
  const label = names.map((name) => {
    const chars = Array.from(name || '你');
    return chars.length > 5 ? chars.slice(0, 4).join('') + '…' : name || '你';
  });
  const winner = label[0] === label[1] ? (r.winner === 1 ? '黑棋' : '白棋') : label[seat];
  return winner + '赢了';
}

function summary(game) {
  const s = game.position;
  return {
    id: game.id,
    kind: game.kind,
    level: game.level,
    scope: game.scope,
    black: game.black,
    ended: game.ended,
    count: s.n,
    result: s.result ? { why: s.result.why, winner: s.result.winner } : null,
    matches: s.matches,
  };
}

module.exports = {
  N,
  row,
  col,
  loc,
  cell,
  modes,
  info,
  validLevel,
  free,
  allowed,
  outgoing,
  five,
  bridges,
  bridge,
  ways,
  bridgesAt,
  suggest,
  start,
  act,
  bot,
  create,
  advance,
  actor,
  canChoose,
  needsPair,
  frame,
  outcome,
  summary,
};
