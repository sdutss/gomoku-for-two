const { SIZE, boardAt } = require('./rules');
const { searchComputer } = require('./computer-search');
const { openingMove } = require('./computer-openings');

const levels = [
  { id: 'easy', name: '低难度', detail: '稳守四连，适合热身' },
  { id: 'medium', name: '中难度', detail: '预判应手，主动抢攻' },
  { id: 'hard', name: '高难度', detail: '深算攻防，追击连续杀棋' },
];
const levelFor = (id) => levels.find((level) => level.id === id) || levels[1];
const directions = [[1, 0], [0, 1], [1, 1], [1, -1]];
const middle = (SIZE - 1) / 2;
const win = 1000000;

function candidates(board) {
  const nearby = new Set();
  for (let i = 0; i < board.length; i++) {
    if (!board[i]) continue;
    const col = i % SIZE, row = Math.floor(i / SIZE);
    for (let y = Math.max(0, row - 2); y <= Math.min(SIZE - 1, row + 2); y++) {
      for (let x = Math.max(0, col - 2); x <= Math.min(SIZE - 1, col + 2); x++) {
        const at = y * SIZE + x;
        if (!board[at]) nearby.add(at);
      }
    }
  }
  if (!nearby.size && !board.some(Boolean)) nearby.add(middle * SIZE + middle);
  return nearby;
}

function threat(board, i, color) {
  const x = i % SIZE, y = Math.floor(i / SIZE);
  let value = 0, linesOfThree = 0, linesOfFour = 0;
  for (const [dx, dy] of directions) {
    let run = 1, open = 0, jump = 0;
    for (const side of [-1, 1]) {
      const sx = dx * side, sy = dy * side;
      let col = x + sx, row = y + sy;
      while (col >= 0 && col < SIZE && row >= 0 && row < SIZE && board[row * SIZE + col] === color) {
        run++;
        col += sx;
        row += sy;
      }
      if (col < 0 || col >= SIZE || row < 0 || row >= SIZE || board[row * SIZE + col]) continue;
      open++;
      let beyond = 0;
      col += sx;
      row += sy;
      while (col >= 0 && col < SIZE && row >= 0 && row < SIZE && board[row * SIZE + col] === color) {
        beyond++;
        col += sx;
        row += sy;
      }
      jump = Math.max(jump, beyond);
    }
    if (run >= 5) return win;
    if (run === 4 || (open && run + jump >= 4)) {
      if (open) {
        linesOfFour++;
        value += run === 4 && open === 2 ? 18000 : 3900;
      }
    } else if (run === 3 && open === 2) {
      linesOfThree++;
      value += 710;
    } else if (open) {
      value += run === 3 || run + jump === 3 ? 105 : run === 2 ? 35 * open : 5 * open;
    }
  }
  return value + (linesOfFour >= 2 ? 12000 : 0) + (linesOfThree >= 2 ? 850 : 0);
}

function rank(board, color) {
  return Array.from(candidates(board), (i) => {
    const attack = threat(board, i, color);
    const defend = threat(board, i, 3 - color);
    const center = SIZE - Math.abs(i % SIZE - middle) - Math.abs(Math.floor(i / SIZE) - middle);
    return { i, attack, defend, score: attack + defend * .93 + center * .12 };
  }).sort((a, b) => b.score - a.score || a.i - b.i);
}

function search(board, color, depth, ply, alpha, beta) {
  const ranked = rank(board, color);
  if (!ranked.length) return 0;
  if (ranked.some((move) => move.attack === win)) return win - ply;
  const forced = ranked.filter((move) => move.defend === win);
  if (forced.length > 1) return -win + ply + 1;
  if ((depth === 0 && !forced.length) || ply === 6) {
    let attack = 0, defend = 0;
    for (const move of ranked) {
      attack = Math.max(attack, move.attack);
      defend = Math.max(defend, move.defend);
    }
    return attack * 1.12 - defend;
  }
  const options = forced.length ? forced : ranked.slice(0, depth >= 2 ? 7 : 5);
  let best = -Infinity;
  for (const move of options) {
    board[move.i] = color;
    const value = -search(board, 3 - color, Math.max(0, depth - 1), ply + 1, -beta, -alpha);
    board[move.i] = 0;
    best = Math.max(best, value);
    alpha = Math.max(alpha, best);
    if (alpha >= beta) break;
  }
  return best;
}

function chooseBaseline(board, color) {
  const ranked = rank(board, color);
  if (!ranked.length) return null;
  const finish = ranked.find((move) => move.attack === win);
  if (finish) return finish.i;
  const block = ranked.find((move) => move.defend === win);
  if (block) return block.i;
  if (ranked.length === 1) return ranked[0].i;

  // Preserve the previous hard-level move ordering and search depth for easy.
  let best = ranked[0], bestScore = -Infinity;
  for (const move of ranked.slice(0, 9)) {
    board[move.i] = color;
    const score = -search(board, 3 - color, 2, 1, -Infinity, -bestScore);
    board[move.i] = 0;
    if (score > bestScore) {
      bestScore = score;
      best = move;
    }
  }
  return best.i;
}

function* beginMove(moves, color, difficulty) {
  const board = boardAt(moves);
  const level = levelFor(difficulty).id;
  if (level === 'easy') return chooseBaseline(board, color);
  const hard = level === 'hard';
  const opening = hard ? openingMove(moves, color) : null;
  return yield* searchComputer(board, color, hard, opening);
}

function chooseMove(moves, color, difficulty) {
  const search = beginMove(moves, color, difficulty);
  let step = search.next();
  while (!step.done) step = search.next();
  return step.value;
}

module.exports = { levels, levelFor, beginMove, chooseMove };
