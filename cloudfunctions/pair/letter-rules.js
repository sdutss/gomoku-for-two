'use strict';

const P = require('./together-rules');
const Classic = require('./rules');
const kinds = [
  { id: 'save', name: '换边救场', headline: '交换黑白，找出能守住四连的一手', tag: '一攻一守', fromRecord: true },
  {
    id: 'tomorrow',
    name: '留给明天',
    headline: '藏起旧谱的最后一手，两人一起猜',
    tag: '猜落点',
    fromRecord: true,
  },
  { id: 'draw', name: '棋盘来信', headline: '七颗棋画一段回忆，让 TA 猜那一天', tag: '七颗子' },
  { id: 'note', name: '最后一封信', headline: '留两个位置，等你选完再读我的心思', tag: '慢慢回' },
];
const check = Classic.requireRule;
const info = (kind) => kinds.find((m) => m.id === kind);
const other = (seat) => 1 - seat;
const available = (g, i) =>
  Number.isInteger(i) && i >= 0 && i < g.size * g.size && !g.moves.some((m) => m.i === i);
function words(value) {
  check(typeof value === 'string', '请留一句话');
  const text = value.replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '').trim();
  check(text && Array.from(text).length <= 36, '请留 1 到 36 个字');
  return text;
}
function points(g, list, n) {
  check(
    Array.isArray(list) && list.length === n && new Set(list).size === n && list.every((i) => available(g, i)),
    '请选择不同的空点'
  );
  return list.slice();
}
// Test every empty intersection, including edges, broken fours, and cross-fours.
// A single defensive move has to stop every immediate win for the same side.
function rescue(record) {
  const board = Classic.boardAt(record.moves);
  for (let n = record.moves.length - 1; n >= 7; n--) {
    board[record.moves[n].i] = 0;
    const { color, i: last } = record.moves[n - 1];
    let only = -1,
      created = false;
    for (let i = 0; i < board.length; i++) {
      if (board[i]) continue;
      board[i] = color;
      const line = Classic.winningLine(board, i);
      board[i] = 0;
      if (!line.length) continue;
      if (only !== -1) {
        only = -1;
        break;
      }
      only = i;
      created = line.includes(last);
    }
    if (only !== -1 && created) return { cut: n, answer: only, color };
  }
  return null;
}
// A playable illustration for couples who have not finished a classic game yet.
function example() {
  return {
    id: 'sample',
    ended: 1,
    source: 'remote',
    black: 0,
    startPly: 0,
    moves: [112, 111, 113, 97, 114, 81, 115, 66, 116].map((i, n) => ({ i, color: (n % 2) + 1 })),
  };
}
function create(id, kind, by, record, now) {
  check(info(kind) && [0, 1].includes(by), '请选择玩法');
  const g = {
    id,
    kind,
    by,
    turn: by,
    started: now,
    updated: now,
    ended: 0,
    seq: 0,
    change: 0,
    stage: 'write',
    size: 9,
    moves: [],
    secret: {},
    locked: [false, false],
  };
  if (kind === 'note') g.pages = [];
  if (info(kind).fromRecord) {
    check(
      record &&
        record.ended &&
        record.moves.length > record.startPly &&
        ['local', 'remote'].includes(record.source),
      '请选择有落子的双人棋谱'
    );
    g.size = 15;
    g.black = record.black;
    g.record = record.id;
    g.stage = 'blind';
    g.turn = -1;
    g.secret.picks = [null, null];
    if (kind === 'save') {
      const threat = rescue(record);
      check(threat, '这盘没有能救的四连，换一盘试试');
      g.moves = record.moves.slice(0, threat.cut);
      g.attack = threat.color;
      g.defender = threat.color === 1 ? record.black : other(record.black);
      g.secret.answer = threat.answer;
    } else {
      g.moves = record.moves.slice(0, -1);
      g.secret.answer = record.moves[g.moves.length].i;
    }
  }
  return g;
}
function visible(g) {
  // Unopened messages and answers live exclusively in this envelope.
  const view = summary(g);
  const fields = [
    'size',
    'moves',
    'pages',
    'black',
    'record',
    'attack',
    'defender',
    'options',
    'line',
    'winner',
    'question',
    'answer',
    'guess',
    'message',
    'guesses',
    'original',
    'solved',
    'use',
    'remaining',
  ];
  for (const field of fields) if (g[field] !== undefined) view[field] = g[field];
  return view;
}
function finish(g, now) {
  g.ended = now;
  g.turn = -1;
  g.stage = 'done';
  g.secret = {};
}
function note(g, seat, cmd, now) {
  if (g.stage === 'write') {
    const count = g.moves.length === 80 ? 1 : 2;
    const list = points(g, cmd.points, count);
    check(Array.isArray(cmd.words) && cmd.words.length === count, '给每个位置留一句想法吧');
    g.secret.words = cmd.words.map(words);
    g.options = list;
    g.turn = other(seat);
    g.stage = 'choose';
    return;
  }
  check(g.stage === 'choose' && g.options.includes(cmd.i), '请从金圈里挑一个');
  const color = g.by === seat ? 2 : 1;
  const board = Array(81).fill(0);
  g.moves = g.moves.concat({ i: cmd.i, color });
  for (const move of g.moves) board[move.i] = move.color;
  g.pages = g.pages.concat({ by: other(seat), words: g.secret.words, points: g.options, i: cmd.i });
  g.secret = {};
  g.options = [];
  g.stage = 'write';
  g.line = P.five(board, cmd.i, color);
  if (g.line.length || g.moves.length === 81) {
    g.winner = g.line.length ? other(seat) : null;
    finish(g, now);
  }
}
function draw(g, seat, cmd, now) {
  if (g.stage === 'write') {
    g.moves = points(g, cmd.points, 7).map((i) => ({ i, color: 1 }));
    g.secret.message = words(cmd.message);
    g.stage = 'ask';
  } else if (g.stage === 'ask') {
    g.question = words(cmd.question);
    g.stage = 'answer';
  } else if (g.stage === 'answer') {
    check(typeof cmd.answer === 'boolean', '只回答是或不是');
    g.answer = cmd.answer;
    g.stage = 'guess';
  } else {
    g.guess = words(cmd.guess);
    g.message = g.secret.message;
    return finish(g, now);
  }
  g.turn = other(seat);
}
function continuation(g, i, now) {
  check(available(g, i), '请点空着的交叉点');
  const color = (g.moves.length % 2) + 1;
  g.moves = g.moves.concat({ i, color });
  g.line = Classic.winningLine(Classic.boardAt(g.moves), i);
  g.remaining--;
  if (g.remaining === 0 || g.line.length || g.moves.length === 225) return finish(g, now);
  g.stage = 'continue';
  g.turn = color === 1 ? other(g.black) : g.black;
}

function replay(g, seat, cmd, now) {
  if (g.stage === 'blind') {
    check(available(g, cmd.i), '请点空着的交叉点');
    g.secret.picks = g.secret.picks.slice();
    g.secret.picks[seat] = cmd.i;
    g.locked = g.locked.slice();
    g.locked[seat] = true;
    if (!g.locked[other(seat)]) {
      g.seq--;
      return;
    }
    g.guesses = g.secret.picks;
    g.original = g.secret.answer;
    g.secret = {};
    if (g.kind === 'save') {
      g.solved = g.guesses.every((i) => i === g.original);
      g.moves = g.moves.concat({ i: g.original, color: 3 - g.attack });
      return finish(g, now);
    }
    g.stage = 'reveal';
    g.turn = g.by;
  } else if (g.stage === 'reveal') {
    if (cmd.finish === true) return finish(g, now);
    check(cmd.use === 0 || cmd.use === 1, '请选择从哪一手继续');
    g.use = cmd.use;
    g.remaining = 4;
    continuation(g, g.guesses[g.use], now);
  } else continuation(g, cmd.i, now);
}
function canChoose(g, seat) {
  return !!g && !g.ended && [0, 1].includes(seat) && (g.stage === 'blind' ? !g.locked[seat] : g.turn === seat);
}
function advance(old, seat, cmd, now) {
  check(old && cmd && cmd.seq === old.seq, '这封信已经更新了');
  check(canChoose(old, seat), '等另一半回信吧');
  const g = { ...old, seq: old.seq + 1, updated: now, change: old.change + 1, secret: { ...old.secret } };
  if (g.kind === 'note') note(g, seat, cmd, now);
  if (g.kind === 'draw') draw(g, seat, cmd, now);
  if (info(g.kind).fromRecord) replay(g, seat, cmd, now);
  return g;
}

function summary(g) {
  const { id, kind, stage, by, turn, started, updated, ended, seq, change, locked } = g;
  return { id, kind, stage, by, turn, started, updated, ended, seq, change, locked };
}
module.exports = { example, summary, info, kinds, rescue, create, visible, advance, canChoose, available, words };
