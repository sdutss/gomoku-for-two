'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../minigame/js/room/together-rules');
const game = (kind, scope = 'local', level = 0, black = 0) =>
  P.create('trial', kind, level, black, scope, 79, 100);
const pick = (g, point, second, extra) =>
  P.advance(g, { type: 'pick', i: P.cell(point), j: second && P.cell(second), ...extra }, 200 + g.seq);
const next = (g, type) => P.advance(g, { type }, 200 + g.seq);
test('单人练习也能逐手回看自己的黑子，以及小兔随后下的白子', () => {
  const before = game('tide', 'solo');
  const g = pick(before, 'E5');
  assert.equal(g.position.n, 2);
  assert.equal(g.frames.length, 2);
  assert.equal(g.frames[0].board, '0'.repeat(40) + '1' + '0'.repeat(40));
  assert.equal(g.frames[1].board.split('2').length, 2);
  assert.equal(before.position.board[40], 0);
  assert.equal(before.frames.length, 0);
});

test('连心桥五关黑白都能参与，不能把金心当普通空点，双人和独练各有 14 种成功顺序', () => {
  const levels = [
    ['F5', 'E4'],
    ['E6', 'G7'],
    ['D5 F5', 'D6 F4'],
    ['F4 H6', 'G4 G6'],
    ['D7 F5', 'D5 F7'],
  ];
  const orders = (value) => (value.includes(' ') ? [value.split(' '), value.split(' ').reverse()] : [[value]]);
  for (const scope of ['remote', 'local', 'solo']) {
    let wins = 0;
    for (const [level, [black, white]] of levels.entries())
      for (const b of orders(black))
        for (const w of orders(white)) {
          let g = game('bridge', scope, level, 1);
          const heart = g.position.board.indexOf(4);
          assert.throws(() => P.advance(g, { type: 'pick', i: heart }, 105));
          for (const [i, x] of b.entries()) {
            assert.equal(P.actor(g), 1);
            g = pick(g, x);
            assert.equal(g.position.result, null);
            assert.equal(P.actor(g), 0);
            g = pick(g, w[i]);
          }
          assert.equal(g.position.result.why, 'bridge');
          const [left, right] = g.position.result.lines;
          assert.deepEqual(
            left.filter((i) => right.includes(i)),
            [g.position.result.heart]
          );
          assert.equal(P.canChoose(g, 0), false);
          wins++;
        }
    assert.equal(wins, 14);
  }
  const incorrect = pick(pick(game('bridge'), 'A1'), 'A2');
  assert.equal(incorrect.position.result.why, 'miss');
});

test('不约而同可以靠同一个点或不同点一起赢，传递手机时没有公开棋谱', () => {
  for (const rounds of [
    [
      ['C5', 'E3'],
      ['D5', 'E4'],
      ['F5', 'E6'],
      ['G5', 'E7'],
      ['E5', 'E5'],
    ],
    [
      ['B5', 'B6'],
      ['C5', 'C6'],
      ['D5', 'D6'],
      ['E5', 'E6'],
      ['F5', 'F6'],
    ],
  ]) {
    let g = game('sync');
    for (const [i, pair] of rounds.entries()) {
      assert.equal(P.actor(g), i % 2);
      const first = pick(g, pair[i % 2]);
      assert.equal(first.position.stage, 'pass');
      assert.deepEqual(first.position.board, g.position.board);
      assert.equal(first.frames.length, i);
      assert.throws(() => pick(first, 'D8'));
      const reveal = pick(next(first, 'pass'), pair[1 - (i % 2)]);
      assert.equal(reveal.position.secret, -1);
      assert.equal(reveal.frames.length, i + 1);
      g = i === 4 ? reveal : next(reveal, 'next');
    }
    assert.equal(g.position.result.winner, 3);
    assert.equal(g.position.matches, rounds[4][0] === rounds[4][1] ? 1 : 0);
    assert.equal(g.position.result.lines.length, 2);
  }
});

test('八子流转先离后落，不能原位续子，42 手同归和棋', () => {
  const cases = [
    ['C5 A1 D5 C3 E5 E3 F5 G3 A9 I3 C9 A7 I9 B2 H8 I8', null],
    ['B2 A1 C5 C3 D5 E3 E5 G3 F5 I3 A9 A7 H8 B4 C9 I8', 'five'],
  ];
  for (const [start, why] of cases) {
    let g = game('tide');
    const positions = start.split(' ');
    for (const p of positions) g = pick(g, p);
    assert.throws(() => pick(g, positions[0]));
    g = pick(g, 'G5');
    assert.equal(g.position.board[P.cell(positions[0])], 0);
    assert.equal(g.position.board.filter((x) => x === 1).length, 8);
    assert.equal(g.position.result && g.position.result.why, why);
  }
  const loop = 'A1 D1 B1 E1 C1 F1 A2 D2 B2 E2 C2 F2 A3 D3 B3 E3 C3 F3'.split(' ');
  let g = game('tide');
  for (let n = 0; n < 42; n++) g = pick(g, loop[n % 18]);
  assert.equal(g.position.result.why, 'cap');
  assert.equal(g.position.result.winner, 0);
});

test('你出我选双方各出一次题后各自自由落子一手，选点之外的落子无效', () => {
  let g = game('offer', 'remote');
  assert.throws(() => pick(g, 'B3', 'B3'));
  g = pick(g, 'B3', 'C4');
  assert.equal(P.canChoose(g, 0), false);
  assert.equal(P.canChoose(g, 1), true);
  assert.throws(() => pick(g, 'C3'));
  g = pick(g, 'C4');
  assert.equal(g.position.board[P.cell('C4')], 1);
  g = pick(g, 'B2', 'C8');
  g = pick(g, 'B2');
  assert.equal(g.position.board[P.cell('B2')], 2);
  assert.equal(P.needsPair(g.position), false);
  g = pick(g, 'D4');
  g = pick(g, 'B6');
  assert.equal(P.needsPair(g.position), true);
  assert.equal(P.actor(g), 0);
});

test('一横一竖只能接搭档选中的行，白鹭下完互换分工，搭档只收到攻或守', () => {
  let g = game('join', 'remote');
  g = pick(g, 'D7', null, { cue: '守' });
  assert.equal(g.position.cue, '守');
  assert.throws(() => pick(g, 'E6'));
  assert.equal(P.actor(g), 1);
  g = pick(g, 'E7');
  assert.equal(g.position.board[P.cell('E7')], 1);
  assert.equal(g.position.board.filter((x) => x === 2).length, 1);
  assert.equal(P.actor(g), 1);
  assert.equal(g.position.stage, 'row');
  g = pick(g, 'A8', null, { cue: 'E8' });
  assert.equal(g.position.cue, '');
  assert.equal(P.actor(g), 0);
});

test('同名胜者标明棋色，较长的昵称仍能看清结果', () => {
  let g = game('tide');
  for (const p of ['B5', 'B6', 'C5', 'C6', 'D5', 'D6', 'E5', 'E6', 'F5']) g = pick(g, p);
  assert.match(P.outcome(g, ['圆圆', '圆圆']), /黑棋.*赢了/);
  const long = P.outcome(g, ['今晚一起去看海的兔子', '小熊']);
  assert.ok(Array.from(long).length <= 7);
  assert.match(long, /赢了$/);
});
