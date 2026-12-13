const { SIZE } = require('./rules');

const points = SIZE * SIZE;
const center = (SIZE - 1) / 2;
const directions = [[1, 0], [0, 1], [1, 1], [1, -1]];
const windows = [31, 62, 124, 248, 496];
const centerPoint = center * SIZE + center;
const lineWin = 4096;
const four = 512;
const three = 128;
const mate = 1000000;
const singleFour = 4300;
const doubleThree = 6300;
const fourAndThree = 10800;
const doubleFour = 90000;
const isForcingMove = (score) => (score >= singleFour && score < doubleThree)
  || (score >= fourAndThree && score < mate);

const lines = Array.from({ length: points }, (_, i) => {
  const x = i % SIZE, y = Math.floor(i / SIZE);
  return directions.map(([dx, dy]) => Array.from({ length: 9 }, (_, slot) => {
    const col = x + (slot - 4) * dx, row = y + (slot - 4) * dy;
    return col < 0 || col >= SIZE || row < 0 || row >= SIZE ? -1 : row * SIZE + col;
  }));
});
const centrality = Array.from({ length: points }, (_, i) =>
  (SIZE - Math.abs(i % SIZE - center) - Math.abs(Math.floor(i / SIZE) - center)) / 8);
const nearby = Array.from({ length: points }, (_, i) => {
  const x = i % SIZE, y = Math.floor(i / SIZE);
  const cells = [];
  for (let row = Math.max(0, y - 2); row <= Math.min(SIZE - 1, y + 2); row++) {
    for (let col = Math.max(0, x - 2); col <= Math.min(SIZE - 1, x + 2); col++) cells.push(row * SIZE + col);
  }
  return cells;
});
const patternCache = new Map();
let seed = 0x23de423c;
const moveKeys = Array.from({ length: points * 4 }, () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed >>> 0;
});

function linePattern(stones, blockers) {
  const key = (blockers << 9) | stones;
  const cached = patternCache.get(key);
  if (cached != null) return cached;
  let wins = 0, openThree = 0, room = 0;
  const twoGaps = [];
  for (const window of windows) {
    if (window & blockers) continue;
    const empty = window & ~stones;
    if (!empty) {
      patternCache.set(key, lineWin);
      return lineWin;
    }
    const afterFirst = empty & (empty - 1);
    if (!afterFirst) wins |= empty;
    else {
      const afterSecond = afterFirst & (afterFirst - 1);
      if (!afterSecond) {
        // If two different pairs share a gap, filling it leaves two distinct winning points.
        if (twoGaps.some((pair) => pair !== empty && (pair & empty))) openThree = three;
        twoGaps.push(empty);
      } else room = Math.max(room, afterSecond & (afterSecond - 1) ? 1 : 14);
    }
  }
  const value = wins ? (wins & (wins - 1) ? four * 2 : four) : openThree + (twoGaps.length ? 45 : room);
  patternCache.set(key, value);
  return value;
}

class Position {
  constructor(board) {
    this.board = board;
    this.patterns = [null, new Uint16Array(points * 4), new Uint16Array(points * 4)];
    this.strength = [null, new Int32Array(points), new Int32Array(points)];
    this.activity = new Uint8Array(points);
    this.count = 0;
    this.key = 0;
    this.signature = 0;
    for (let i = 0; i < points; i++) {
      if (!board[i]) continue;
      this.count++;
      const keyIndex = i * 2 + board[i] - 1;
      this.key ^= moveKeys[keyIndex];
      this.signature ^= moveKeys[points * 2 + keyIndex];
      for (const at of nearby[i]) this.activity[at]++;
    }
    for (let i = 0; i < points; i++) if (!board[i]) this.update(i);
  }

  update(i, changedAxis) {
    if (this.board[i]) return;
    const begin = changedAxis == null ? 0 : changedAxis;
    const end = changedAxis == null ? 4 : changedAxis + 1;
    for (let axis = begin; axis < end; axis++) {
      let black = 0, white = 0, edge = 0;
      for (let slot = 0; slot < 9; slot++) {
        const at = lines[i][axis][slot];
        const bit = 1 << slot;
        if (at < 0) edge |= bit;
        else if (this.board[at] === 1) black |= bit;
        else if (this.board[at] === 2) white |= bit;
      }
      this.patterns[1][i * 4 + axis] = linePattern(black | 16, white | edge);
      this.patterns[2][i * 4 + axis] = linePattern(white | 16, black | edge);
    }
    for (const color of [1, 2]) {
      let finish = 0, freeThree = 0, base = 0, won = false;
      for (let axis = 0; axis < 4; axis++) {
        const value = this.patterns[color][i * 4 + axis];
        won = won || value === lineWin;
        finish += (value % lineWin) >> 9;
        freeThree += (value & three) ? 1 : 0;
        base += value & (three - 1);
      }
      this.strength[color][i] = won ? mate
        : finish > 1 ? doubleFour + base
          : finish ? singleFour + freeThree * (fourAndThree - singleFour) + base
            : freeThree > 1 ? doubleThree + base : freeThree * 870 + base;
    }
  }

  set(i, color) {
    const keyIndex = i * 2 + (color || this.board[i]) - 1;
    this.key ^= moveKeys[keyIndex];
    this.signature ^= moveKeys[points * 2 + keyIndex];
    this.board[i] = color;
    const change = color ? 1 : -1;
    this.count += change;
    for (const at of nearby[i]) this.activity[at] += change;
    for (let axis = 0; axis < 4; axis++) {
      for (const at of lines[i][axis]) if (at >= 0 && at !== i) this.update(at, axis);
    }
    if (!color) this.update(i);
  }
}

function moveOrder(a, b) { return b.score - a.score || a.i - b.i; }

function rankedMoves(position, color, sorted = true) {
  const attack = position.strength[color], defend = position.strength[3 - color];
  let winning = -1, forced = -1, threats = 0, fork = -1, enemyFork = false;
  const moves = [];
  for (let i = 0; i < points; i++) {
    if (position.board[i]) continue;
    const own = attack[i], other = defend[i];
    if (own === mate) { winning = i; break; }
    if (other === mate) { forced = i; threats++; }
    if (own >= doubleFour) fork = i;
    if (other >= doubleFour) enemyFork = true;
    if (own >= 870 || other >= 870 || position.activity[i]) {
      moves.push({ i, attack: own, defend: other, score: own + other * .97 + centrality[i] + position.activity[i] * 2 });
    }
  }
  // A nearly saturated or quiet board can have legal points outside the scored windows.
  if (!moves.length && position.count < points && winning < 0) {
    const i = position.board.indexOf(0);
    moves.push({ i, attack: attack[i], defend: defend[i], score: centrality[i] });
  }
  if (sorted) moves.sort(moveOrder);
  return { moves, winning, forced, threats, fork, enemyFork };
}

function estimate(moves) {
  let ours = 0, theirs = 0, nextOurs = 0, nextTheirs = 0;
  for (const { attack, defend } of moves) {
    if (attack > ours) { nextOurs = ours; ours = attack; }
    else nextOurs = Math.max(nextOurs, attack);
    if (defend > theirs) { nextTheirs = theirs; theirs = defend; }
    else nextTheirs = Math.max(nextTheirs, defend);
  }
  return ours * 1.13 - theirs + (nextOurs - nextTheirs) * .23;
}

function forcingPoints(position, color) {
  const ours = position.strength[color], theirs = position.strength[3 - color];
  const wins = [], replies = [], attacks = [];
  for (let i = 0; i < points; i++) {
    if (position.board[i]) continue;
    if (ours[i] === mate) wins.push(i);
    if (theirs[i] === mate) replies.push(i);
    if (isForcingMove(ours[i])) attacks.push(i);
  }
  attacks.sort((a, b) => ours[b] - ours[a]);
  return { wins, replies, attacks };
}

function* findForcedWin(position, color, remaining, budget) {
  if (budget.nodes >= budget.max) return -1;
  if (++budget.nodes % 40 === 0) yield;
  const { wins, replies, attacks } = forcingPoints(position, color);
  if (wins.length) return wins[0];
  if (remaining === 0 || replies.length > 1) return -1;
  for (const i of replies.length ? replies : attacks) {
    position.set(i, color);
    const next = forcingPoints(position, color);
    let winsAfterReply = !next.replies.length && next.wins.length > 1;
    if (!next.replies.length && next.wins.length === 1) {
      const reply = next.wins[0];
      position.set(reply, 3 - color);
      winsAfterReply = (yield* findForcedWin(position, color, remaining - 1, budget)) >= 0;
      position.set(reply, 0);
    }
    position.set(i, 0);
    if (winsAfterReply) return i;
  }
  return -1;
}

function* findThreatWin(position, color, remaining, budget) {
  if (budget.nodes >= budget.max) return -1;
  if (++budget.nodes % 40 === 0) yield;

  const { wins, replies, attacks } = forcingPoints(position, color);
  if (wins.length) return wins[0];
  if (remaining === 0 || replies.length > 1) return -1;

  const strength = position.strength[color];
  if (!replies.length && attacks.length && strength[attacks[0]] >= doubleFour) return attacks[0];
  const emerging = [];
  if (!replies.length && remaining > 1) {
    for (let i = 0; i < points; i++) {
      if (!position.board[i] && strength[i] >= 870 && !isForcingMove(strength[i])) emerging.push(i);
    }
    emerging.sort((a, b) => strength[b] - strength[a]);
  }
  const promising = attacks.concat(emerging);
  for (const i of replies.length ? replies : promising) {
    position.set(i, color);
    const verified = yield* survivesDefenses(position, color, remaining - 1, budget);
    position.set(i, 0);
    if (verified) return i;
    if (budget.nodes >= budget.max) break;
  }
  return -1;
}

function* survivesDefenses(position, color, remaining, budget) {
  const next = forcingPoints(position, color);
  if (next.replies.length) return false;
  if (next.wins.length > 1) return true;
  const opponent = 3 - color;
  const replies = new Set(next.wins);
  if (!replies.size) {
    if (remaining === 0) return false;
    // A move outside these lines leaves every winning continuation intact.
    for (const fork of next.attacks) {
      if (position.strength[color][fork] < doubleFour) continue;
      for (const line of lines[fork]) {
        for (const i of line) if (i >= 0 && !position.board[i]) replies.add(i);
      }
    }
    if (!replies.size) return false;
    // A counter-four can also take away the attacker's turn, even across the board.
    const defense = forcingPoints(position, opponent);
    for (const i of defense.attacks) replies.add(i);
  }

  const ordered = [...replies].sort((a, b) => position.strength[color][b] - position.strength[color][a]);
  for (const i of ordered) {
    position.set(i, opponent);
    const win = (yield* findThreatWin(position, color, remaining, budget)) >= 0;
    position.set(i, 0);
    if (!win) return false;
  }
  return true;
}

function* evaluate(position, color, depth, ply, alpha, beta, limit) {
  if (limit.nodes >= limit.max) return null;
  limit.nodes++;
  if (limit.nodes % 40 === 0) yield;

  const key = position.key * 2 + color - 1;
  const cached = depth > 0 && limit.cache && limit.cache.get(key);
  if (cached && cached.signature === position.signature && cached.depth >= depth
    && (cached.kind === 'exact' || (cached.kind === 'lower' && cached.score >= beta)
      || (cached.kind === 'upper' && cached.score <= alpha))) return cached.score;
  const originalAlpha = alpha;
  const { moves, winning, forced, threats, fork, enemyFork } = rankedMoves(position, color, !limit.cache);
  if (winning >= 0) return mate - ply;
  if (threats > 1) return -mate + ply + 1;
  if (threats === 0 && fork >= 0) return mate - ply - 2;
  if (!moves.length) return 0;

  const quiet = depth <= 0;
  const atHorizon = quiet && (ply >= limit.horizon || (forced < 0 && !limit.quietSearch));
  if (atHorizon) return forced >= 0 ? -12000 : estimate(moves);
  let active;
  if (forced >= 0) active = [forced];
  else if (!quiet || enemyFork) {
    if (limit.cache) moves.sort(moveOrder);
    active = moves.slice(0, quiet ? 8 : ply < 3 ? limit.width : limit.innerWidth).map(({ i }) => i);
  } else active = moves.filter(({ attack }) => isForcingMove(attack)).sort(moveOrder)
    .slice(0, 4).map(({ i }) => i);

  // Search the previous iteration's strongest reply first to tighten the search bounds sooner.
  const previous = limit.order.get(key);
  if (previous != null && active.includes(previous)) {
    active.splice(active.indexOf(previous), 1);
    active.unshift(previous);
  }
  // A voluntary forcing move is optional. An immediate threat or an approaching fork requires a reply.
  let best = quiet && forced < 0 && !enemyFork ? estimate(moves) : -Infinity;
  alpha = Math.max(alpha, best);
  let bestMove = null;
  for (const move of active) {
    if (alpha >= beta) break;
    position.set(move, color);
    const response = yield* evaluate(position, 3 - color, depth - 1, ply + 1, -beta, -alpha, limit);
    position.set(move, 0);
    if (response === null) return null;
    if (-response > best) {
      best = -response;
      bestMove = move;
    }
    alpha = Math.max(alpha, best);
  }
  if (bestMove != null) limit.order.set(key, bestMove);
  if (depth > 0 && limit.cache && (!cached || cached.depth <= depth)) {
    limit.cache.set(key, { signature: position.signature, depth, score: best, kind: best <= originalAlpha ? 'upper' : best >= beta ? 'lower' : 'exact' });
  }
  return best;
}

function* searchComputer(board, color, hard, opening = null) {
  const first = board.findIndex(Boolean);
  if (first < 0) return centerPoint;
  if (opening === null && !board[centerPoint] && board.every((stone, i) => !stone || i === first)) {
    return centerPoint;
  }
  const position = new Position(board);
  const { moves, winning, forced, fork } = rankedMoves(position, color);
  if (winning >= 0) return winning;
  if (forced >= 0) return forced;
  if (fork >= 0) return fork;
  if (moves.length < 2) return moves.length ? moves[0].i : null;
  const limit = hard
    ? { max: 84000, nodes: 0, width: 16, innerWidth: 9, horizon: 19, quietSearch: true, cache: new Map() }
    : { max: 1500, nodes: 0, width: 8, innerWidth: 5, horizon: 7, quietSearch: false };
  limit.order = new Map();
  let candidates = moves.slice(0, hard ? 21 : 10);
  if (hard) {
    const finish = yield* findForcedWin(position, color, 7, { nodes: 0, max: 1700 });
    if (finish >= 0) return finish;
    // If the opponent already has a forcing win, reject replies that let that win survive.
    const attack = yield* findThreatWin(position, color, 6, { nodes: 0, max: 4500 });
    if (attack >= 0) return attack;
    const opponent = 3 - color;
    const probe = yield* findThreatWin(position, opponent, 6, { nodes: 0, max: 3400 });
    if (probe >= 0) {
      const replies = moves.slice(0, 30);
      const confirmedLosses = new Set();
      const checks = { nodes: 0, max: 7200 };
      for (const option of replies) {
        position.set(option.i, color);
        const result = yield* findThreatWin(position, opponent, 6, checks);
        position.set(option.i, 0);
        if (result >= 0) confirmedLosses.add(option.i);
        if (checks.nodes >= checks.max) break;
      }
      const eligible = replies.filter(({ i }) => !confirmedLosses.has(i));
      if (eligible.length) candidates = eligible.slice(0, 21);
    }
  }
  let chosen = candidates[0].i;
  if (opening !== null && !board[opening]) {
    const hint = moves.find(({ i }) => i === opening);
    if (hint && candidates.includes(hint)) chosen = opening;
    if (hint && !candidates.includes(hint) && position.count <= 3) {
      candidates.push(hint);
      chosen = opening;
    }
  }
  for (const depth of hard ? [1, 3, 5, 6, 7, 8, 9] : [1, 3, 4]) {
    let best = -Infinity, next = chosen;
    const ordered = [chosen, ...candidates.filter(({ i }) => i !== chosen).map(({ i }) => i)];
    let completed = true;
    for (const i of ordered) {
      position.set(i, color);
      const reply = yield* evaluate(position, 3 - color, depth - 1, 1, -Infinity, -best, limit);
      position.set(i, 0);
      if (reply === null) { completed = false; break; }
      if (-reply > best) { best = -reply; next = i; }
      if (best > mate - 30 && (!hard || depth >= 5)) return next;
    }
    if (!completed) break;
    chosen = next;
    if (hard) yield chosen;
  }
  return chosen;
}

module.exports = { searchComputer };
