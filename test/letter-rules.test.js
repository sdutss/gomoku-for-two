'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Letters = require('../minigame/js/room/letter-rules');
const create = (kind, record = null, seat = 0) => Letters.create('letter-sample', kind, seat, record, 500);
const play = (g, seat, action) => Letters.advance(g, seat, { ...action, seq: g.seq }, g.updated + 1);
test('最后一封信先只给出两处位置，选好再翻开两句心意，收信人继续回赠，连五后收好', () => {
  let g = create('note');
  assert.throws(() => play(g, 0, { points: [4, 4], words: ['一样', '一样'] }));
  assert.throws(() => play(g, 0, { points: [4, 7], words: ['只有一句'] }));
  for (const [i, cell] of [20, 1, 21, 2, 22, 3, 23, 4, 24].entries()) {
    const who = i % 2;
    const words = ['就想挨着你' + i, '猜你会走这里' + i];
    g = play(g, who, { points: [cell, 80], words });
    assert.deepEqual(Letters.visible(g, 1 - who).options, [cell, 80]);
    assert.equal(JSON.stringify(Letters.visible(g, 1 - who)).includes(words[0]), false);
    assert.throws(() => play(g, who, { i: cell }));
    assert.throws(() => play(g, 1 - who, { i: 77 }));
    g = play(g, 1 - who, { i: cell });
    assert.deepEqual(Letters.visible(g, 1 - who).pages[i].words, words);
    if (i < 8) assert.equal(g.turn, 1 - who);
  }
  assert.equal(g.stage, 'done');
  assert.equal(g.winner, 0);
  assert.deepEqual(g.line, [20, 21, 22, 23, 24]);
});

test('棋盘来信恰好七个点，只能问一次是非题，猜完再看原话', () => {
  let g = create('draw', null, 1);
  const points = [0, 1, 8, 9, 10, 11, 12],
    message = '初秋一起去北海公园划船';
  assert.throws(() => play(g, 1, { points: [0, 1], message }));
  g = play(g, 1, { points, message });
  assert.equal(g.moves.length, 7);
  assert.equal(g.stage, 'ask');
  assert.doesNotMatch(JSON.stringify(Letters.visible(g)), /北海公园/);
  g = play(g, 0, { question: '是在外面吗？' });
  assert.throws(() => play(g, 0, { question: '是冬天吗？' }));
  assert.throws(() => play(g, 1, { answer: 'false' }));
  g = play(g, 1, { answer: true });
  assert.equal(g.answer, true);
  assert.doesNotMatch(JSON.stringify(Letters.visible(g)), /北海公园/);
  g = play(g, 0, { guess: '去划船那次' });
  assert.equal(g.stage, 'done');
  assert.equal(g.message, message);
  assert.equal(g.guess, '去划船那次');
});

const old = (indices, black = 0) => ({
  id: 'game-sample',
  source: 'remote',
  moves: indices.map((i, n) => ({ color: (n % 2) + 1, i })),
  black,
  ended: 300,
  startPly: 0,
});
test('留给明天隐去最后一手，猜测都锁定才揭晓，可从其中一手再走三步，旧谱保持原样', () => {
  const r = old([112, 127, 113, 128, 114, 129, 115, 130, 116]);
  const original = JSON.stringify(r);
  let g = create('tomorrow', r, 1);
  assert.equal(g.moves.length, 8);
  assert.equal(g.stage, 'blind');
  assert.equal(g.size, 15);
  assert.ok(!JSON.stringify(Letters.visible(g)).includes('116'));
  assert.throws(() => play(g, 0, { i: 112 }));
  g = play(g, 0, { i: 10 });
  assert.equal(g.seq, 0);
  assert.throws(() => play(g, 0, { i: 22 }));
  assert.equal(Letters.visible(g).guesses, undefined);
  g = play(g, 1, { i: 116 });
  assert.equal(g.original, 116);
  assert.deepEqual(g.guesses, [10, 116]);
  assert.equal(g.stage, 'reveal');
  g = play(g, 1, { use: 0 });
  assert.equal(g.moves[8].i, 10);
  assert.equal(g.moves[8].color, 1);
  assert.equal(g.turn, 1);
  g = play(g, 1, { i: 0 });
  g = play(g, 0, { i: 12 });
  g = play(g, 1, { i: 16 });
  assert.equal(g.moves.length, 12);
  assert.equal(g.stage, 'done');
  assert.equal(JSON.stringify(r), original);
});

test('换边救场只从能一手堵住的四连出题，原进攻方改为防守，轮流提交不会泄露第一个落点', () => {
  assert.throws(() => create('save', old([112, 0, 113, 16, 114, 50, 115, 75, 116])), /能救/);
  const r = old([112, 111, 113, 1, 114, 2, 115, 3, 116], 1);
  let g = create('save', r);
  assert.equal(g.defender, 1);
  assert.equal(g.moves.length, 7);
  assert.equal(g.attack, 1);
  g = play(g, 1, { i: 116 });
  assert.equal(Letters.visible(g).original, undefined);
  assert.throws(() => play(g, 1, { i: 41 }));
  g = play(g, 0, { i: 116 });
  assert.equal(g.stage, 'done');
  assert.equal(g.solved, true);
  assert.equal(g.original, 116);
  assert.equal(g.moves.at(-1).color, 2);
  let miss = play(create('save', r), 0, { i: 0 });
  miss = play(miss, 1, { i: 116 });
  assert.equal(miss.solved, false);
  assert.equal(miss.original, 116);
  assert.equal(r.moves.length, 9);
});
