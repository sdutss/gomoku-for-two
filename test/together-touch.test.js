'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { phones, frame } = require('./phones');

test('邀请与核对在小屏双机可完成，配对确认的原回执迟到时同步结果立即解锁', async (t) => {
  const [a, b] = await phones(t);
  await a.tap('home-邀请另一半');
  await b.open(a.cards[0]);
  assert.match(b.text, /我想加入/);
  await b.tap('pair-primary');
  assert.match(b.text, /等对方确认/);
  await a.reload();
  await a.tap('home-核对申请');
  const pin = b.text.split('两边核对码\n')[1].split('\n')[0];
  assert.ok(a.text.includes(pin));
  await a.tap('pair-primary');
  const release = a.hold('pairApprove');
  await a.answer();
  await b.reload();
  assert.match(b.text, /一起下棋/);
  await a.reload();
  assert.match(a.text, /一起下棋/);
  await a.tap('home-一起下棋');
  release();
  await frame();
  await b.reload();
  assert.match(b.text, /同意开局/);
});

async function paired(t, size) {
  const [a, b] = await phones(t, 2, size);
  await a.tap('home-邀请另一半');
  await b.open(a.cards[0]);
  await b.tap('pair-primary');
  await a.reload();
  await a.tap('home-核对申请');
  await a.tap('pair-primary');
  await a.answer();
  await b.reload();
  return [a, b];
}
async function invite(a, b, kind) {
  await a.tap('open-plays');
  await a.tap('play-' + kind);
  await a.tap('begin-play');
  await b.reload();
  await b.tap('home-一起玩');
  await a.reload();
}
test('补完连心桥时另一半已离开棋盘，TA 回来先看到结果，可以从回忆重看和再约', async (t) => {
  const [a, b] = await paired(t);
  await invite(a, b, 'bridge');
  await a.stone('F5');
  await a.tap('duet-confirm');
  await a.tap('duet-back');
  a.events.Hide();
  await b.reload();
  await b.stone('E4');
  await b.tap('duet-confirm');
  assert.match(b.text, /搭好桥/);
  a.events.Show({});
  await frame();
  assert.match(a.text, /查看结果/);
  await a.tap('home-查看结果');
  assert.match(a.text, /搭好桥/);
  await a.tap('duet-finish');
  assert.match(a.text, /一起下棋/);
  await a.tap('open-plays');
  await a.tap('play-diary');
  assert.match(a.text, /连心桥/);
});

test('快速切换两张不同配对卡，新邀请尚未核实时不能拿旧昵称提交申请', async (t) => {
  const [a, b, c] = await phones(t, 3);
  await a.tap('home-邀请另一半');
  await c.tap('home-邀请另一半');
  await b.open(a.cards[0]);
  assert.match(b.text, /我想加入/);
  const release = b.hold('sync');
  await b.open(c.cards[0]);
  assert.doesNotMatch(b.text, /我想加入/);
  assert.match(b.text, /正在核对/);
  release();
  await frame();
  await b.tap('pair-primary');
  await a.reload();
  await c.reload();
  assert.doesNotMatch(a.text, /核对申请/);
  assert.match(c.text, /核对申请/);
});

test('从一起玩发配对卡，一次核对后原关卡留在棋室，另一半点一次赴约', async (t) => {
  const [a, b] = await phones(t, 2, [390, 844]);
  for (const id of ['open-plays', 'scope-remote', 'play-bridge', 'bridge-2', 'begin-play', 'pair-primary'])
    await a.tap(id);
  assert.match(a.cards[0].title, /连心桥.*3/);
  await b.open(a.cards[0]);
  assert.match(b.text, /连心桥.*3/);
  await b.tap('pair-primary');
  await a.reload();
  await a.tap('pair-primary');
  assert.match(a.modals[0].content, /连心桥.*3/);
  await a.answer();
  await b.reload();
  assert.match(b.text, /连心桥.*3/);
  await b.tap('home-一起玩');
  await a.reload();
  assert.match(a.text, /3\s*\/\s*5/);
  assert.match(b.text, /3\s*\/\s*5/);
});

async function localRecord(a) {
  await a.tap('resume-local');
  await a.tap('mode-slow');
  for (const point of ['H8', 'H9', 'I8', 'I9', 'J8', 'J9', 'K8', 'K9', 'L8']) {
    await a.stone(point);
    await a.stone(point);
  }
  assert.match(a.text, /对局结果/);
}
test('小屏棋谱首屏可直接点进最近一盘，按时间和同屏筛选后仍然可见', async (t) => {
  const [a] = await phones(t, 1);
  await localRecord(a);
  await a.tap('back');
  await a.tap('tab-archive');
  assert.ok(
    a.buttons.some((b) => b.id.startsWith('record-') && b.h >= 50),
    '第一行完整可点'
  );
  await a.tap('filter-type');
  await a.tap('sheet-2');
  await a.tap('filter-time');
  await a.tap('sheet-1');
  assert.match(a.text, /同屏对弈/);
  assert.match(a.text, /7 天/);
  await a.tap(/^record-/);
  assert.match(a.text, /整局回放/);
});

test('复盘按上一手、下一手或直接点棋子定位，移动手指不会误跳，返回仍是原赛果', async (t) => {
  const [a] = await phones(t, 1);
  await localRecord(a);
  await a.tap('replay-result');
  await a.tap('replay-toggle');
  await a.tap('replay-next');
  assert.match(a.text, /1 \/ 9/);
  await a.tap('replay-next');
  assert.match(a.text, /2 \/ 9/);
  await a.stone('H8', 'I8');
  assert.match(a.text, /2 \/ 9/);
  await a.stone('H8');
  assert.match(a.text, /1 \/ 9/);
  await a.tap('replay-prev');
  assert.match(a.text, /0 \/ 9/);
  await a.tap('back');
  assert.match(a.text, /对局结果/);
});

test('小屏也能把「守」交给远端搭档，对方只能在指定行落子', async (t) => {
  const [a, b] = await paired(t);
  await invite(a, b, 'join');
  await a.stone('B5');
  await a.tap('duet-aux');
  await a.tap('sheet-1');
  await a.tap('duet-confirm');
  await b.reload();
  assert.match(b.text, /守/);
  await b.stone('D4');
  assert.match(b.text, /第 5 行/);
  await b.stone('E5');
  await b.tap('duet-confirm');
  await a.reload();
  assert.match(b.text, /你来选行/);
});

test('从一起玩写棋盘来信，选七颗后再写字，发送时离线可重试，收到问题再答，猜之前看不到原话', async (t) => {
  const [a, b] = await paired(t, [390, 844]);
  for (const id of ['open-plays', 'mailbox', 'letter-draw', 'post-start']) await a.tap(id);
  for (const p of ['B3', 'C3', 'D4', 'E5', 'F4', 'G3', 'H3']) await a.stone(p);
  await a.tap('letter-main');
  await a.answer(true, '我们第一次看海');
  assert.match(a.text, /寄给/);
  a.events.NetworkStatusChange({ isConnected: false });
  assert.match(a.text, /重新连接/);
  await a.reload();
  await a.tap('letter-main');
  await b.reload();
  await b.tap('home-mail');
  assert.doesNotMatch(b.text, /第一次看海/);
  await b.tap('letter-main');
  await b.answer(true, '在海边吗？');
  await b.tap('letter-main');
  await a.reload();
  assert.match(a.text, /在海边吗/);
  await a.tap('letter-yes');
  await a.tap('letter-main');
  await b.reload();
  assert.doesNotMatch(b.text, /第一次看海/);
  await b.tap('letter-main');
  await b.answer(true, '旅行那次');
  await b.tap('letter-main');
  assert.match(b.text, /我们第一次看海/);
  await a.reload();
  assert.match(a.text, /旅行那次/);
});

test('无旧谱时可以同屏试换边救场，交接时看不到上一位选点，最后能从往来重读', async (t) => {
  const [a] = await phones(t, 1);
  for (const id of ['open-plays', 'mailbox', 'letter-save', 'post-start', 'post-example']) await a.tap(id);
  await a.answer();
  assert.match(a.text, /防守方/);
  await a.stone('L8');
  await a.tap('letter-main');
  assert.match(a.text, /接到手机/);
  assert.doesNotMatch(a.text, /L8/);
  await a.tap('post-take');
  await a.stone('L8');
  await a.tap('letter-main');
  assert.match(a.text, /一起守住/);
  await a.tap('letter-main');
  await a.tap('post-archive');
  await a.tap(/^post-row-/);
  assert.match(a.text, /一起守住/);
});

test('双方从共同棋谱各选默契一手，第二个人确认前不显示手数，揭晓后能跳转，能直接从这里重下', async (t) => {
  const [a, b] = await paired(t, [390, 844]);
  await localRecord(a);
  await a.reload();
  await b.reload();
  await a.tap('back');
  for (const phone of [a, b]) {
    await phone.tap('tab-archive');
    await phone.tap(/^record-/);
  }
  await a.stone('J8');
  await a.tap('replay-more');
  await a.tap('sheet-0');
  await a.answer();
  await b.reload();
  assert.match(b.text, /等你选/);
  assert.doesNotMatch(b.text, /第 5 手/);
  await b.stone('H8');
  await b.tap('replay-more');
  await b.tap('sheet-0');
  await b.answer();
  await a.reload();
  assert.match(a.text, /第 5 手/);
  assert.match(a.text, /第 1 手/);
  await a.tap('replay-more');
  await a.tap('sheet-0');
  await a.tap('sheet-1');
  assert.match(a.text, /1 \/ 9/);
  await a.tap('replay-more');
  await a.tap('sheet-1');
  await a.answer();
  assert.match(a.text, /收藏/);
  await a.tap('replay-more');
  await a.tap('sheet-2');
  await a.answer();
  await b.tap('back');
  await b.tap('tab-home');
  await b.reload();
  assert.match(b.text, /第 1 手/);
  assert.match(b.text, /练习/);
});

test('同一画面连点下一关不会撤回，主动去回看会撤回准备，另一半仍能在原结果页等待', async (t) => {
  const [a, b] = await paired(t);
  await invite(a, b, 'bridge');
  await a.stone('F5');
  await a.tap('duet-confirm');
  await b.reload();
  await b.stone('E4');
  await b.tap('duet-confirm');
  await a.reload();
  await a.tap('duet-confirm');
  assert.match(a.text, /已准备/);
  assert.ok(!a.buttons.some((b) => b.id === 'duet-confirm'));
  assert.ok(a.buttons.some((b) => b.id === 'duet-unready'));
  await a.tap('duet-replay');
  assert.match(a.text, /上一步/);
  await b.reload();
  assert.doesNotMatch(b.text, /另一半还想/);
  await b.tap('duet-confirm');
  await a.reload();
  assert.match(a.text, /上一步/);
  await a.tap('back');
  assert.match(a.text, /下一关/);
  await a.tap('duet-confirm');
  await b.reload();
  assert.match(a.text, /2\/5/);
  assert.match(b.text, /2\/5/);
});

test('断网时允许先选点，不把确认当作成局，重连后由本人重新确认，延迟回执不阻塞下一手', async (t) => {
  const [a, b] = await paired(t);
  await invite(a, b, 'tide');
  a.events.NetworkStatusChange({ isConnected: false });
  await a.stone('D4');
  await a.stone('D4');
  assert.match(a.text, /重新连接/);
  await b.reload();
  assert.match(b.text, /等 TA 落黑棋/);
  await a.reload();
  assert.match(a.text, /D4/);
  const release = a.hold('duetMove');
  await a.tap('duet-confirm');
  await b.reload();
  await b.stone('D5');
  await b.tap('duet-confirm');
  await a.reload();
  assert.match(a.text, /你来落黑棋/);
  assert.doesNotMatch(a.text, /正在同步/);
  await a.stone('E4');
  release();
  await frame();
  await a.tap('duet-confirm');
  await b.reload();
  assert.match(b.text, /第 4/);
});

test('两端同时提交暗选，在揭晓和下一轮之间重连不会跳轮或泄露选择', async (t) => {
  const [a, b] = await paired(t, [375, 667]);
  await invite(a, b, 'sync');
  await a.stone('C5');
  await b.stone('C5');
  const done = a.hold('duetMove');
  await a.tap('duet-confirm');
  await b.reload();
  assert.match(b.text, /C5/);
  await b.tap('duet-confirm');
  await a.reload();
  for (const phone of [a, b]) assert.match(phone.text, /想到一起/);
  done();
  await frame();
  await a.tap('duet-confirm');
  await b.reload();
  a.events.Hide();
  await b.tap('duet-confirm');
  a.events.Show();
  await frame();
  await b.stone('C6');
  await b.tap('duet-confirm');
  await a.reload();
  assert.match(a.text, /选好啦/);
  assert.doesNotMatch(a.text, /C6/);
  await a.stone('D6');
  await a.tap('duet-confirm');
  await b.reload();
  for (const phone of [a, b]) assert.match(phone.text, /黑棋 D6.*白棋 C6/);
});

test('同屏练习里收到另一半的约棋不会退出当前局，点查看可以先读清玩法再决定', async (t) => {
  const [a, b] = await paired(t);
  for (const id of ['open-plays', 'scope-solo', 'play-join', 'begin-play']) await b.tap(id);
  await b.stone('B2');
  for (const id of ['open-plays', 'play-sync', 'begin-play']) await a.tap(id);
  await b.reload();
  await b.tap(/^duet-incoming-/);
  assert.match(b.modals[0].title, /不约而同/);
  await b.answer(false);
  assert.match(b.text, /第 2 行/);
  await b.tap(/^duet-incoming-/);
  await b.answer(true);
  assert.match(b.text, /请你暗选/);
  await b.tap('duet-back');
  await b.tap('open-plays');
  await b.tap('scope-solo');
  await b.tap('play-join');
  assert.match(b.text, /接着/);
});

test('长回执时双方仍在前台，配对不必等空闲轮询周期，1.5 秒内可继续约棋', async (t) => {
  const [a, b] = await phones(t);
  await a.tap('home-邀请另一半');
  await b.open(a.cards[0]);
  await b.tap('pair-primary');
  await a.reload();
  await a.tap('home-核对申请');
  await a.tap('pair-primary');
  const release = a.hold('pairApprove');
  await a.answer();
  const deadline = Date.now() + 1500;
  while (Date.now() < deadline && !a.text.includes('一起下棋')) await new Promise((r) => setTimeout(r, 30));
  assert.match(a.text, /一起下棋/);
  release();
  await frame();
});

test('配对在独练中生效时保持棋局，配对前的同屏回忆仍可在本机看，另一人看不到', async (t) => {
  const [a, b] = await phones(t, 2, [390, 844]);
  await a.tap('home-邀请另一半');
  await b.open(a.cards[0]);
  await b.tap('pair-primary');
  await b.tap('back');
  for (const id of ['open-plays', 'scope-local', 'play-bridge', 'begin-play']) await b.tap(id);
  await b.stone('F5');
  await b.tap('duet-confirm');
  await b.stone('E4');
  await b.tap('duet-confirm');
  await b.tap('duet-finish');
  await b.tap('open-plays');
  await b.tap('scope-solo');
  await b.tap('play-tide');
  await b.tap('begin-play');
  await b.stone('A1');
  await b.tap('duet-confirm');
  await a.reload();
  await a.tap('home-核对申请');
  await a.tap('pair-primary');
  await a.answer();
  await b.reload();
  assert.match(b.text, /第 3/);
  await b.tap('duet-back');
  await b.tap('back');
  await b.tap('play-diary');
  assert.match(b.text, /连心桥/);
  await b.tap(/^memory-/);
  assert.match(b.text, /搭好桥/);
  await a.tap('open-plays');
  await a.tap('play-diary');
  assert.doesNotMatch(a.text, /连心桥/);
});

test('最后一封信等对方挑好才拆，TA 交回位置后双方都能前后翻阅，切后台再回来仍在', async (t) => {
  const [a, b] = await paired(t, [390, 844]);
  for (const id of ['open-plays', 'mailbox', 'letter-note', 'post-start']) await a.tap(id);
  await a.stone('B2');
  await a.stone('G3');
  await a.tap('letter-main');
  await a.answer(true, '留给春天');
  await a.answer(true, '留给明年');
  await a.tap('letter-main');
  await b.reload();
  await b.tap('home-mail');
  assert.doesNotMatch(b.text, /留给春天/);
  await b.stone('A2');
  assert.match(b.text, /金圈/);
  await b.stone('B2');
  await b.tap('letter-main');
  assert.match(b.modals[0].content, /春天/);
  await b.answer();
  await b.stone('D4');
  await b.stone('E5');
  await b.tap('letter-main');
  await b.answer(true, '这步很喜欢');
  await b.answer(true, '最中间见');
  await b.tap('letter-main');
  a.events.Hide();
  a.events.Show({});
  await frame();
  await a.stone('E5');
  await a.tap('letter-main');
  assert.match(a.modals[0].content, /最中间/);
  await a.answer();
  await a.tap('letter-right');
  assert.match(a.text, /第 1 手/);
  assert.match(a.text, /第 2 手/);
});

test('从旧谱发起留给明天，双方可以同时暗猜。对方先锁定也不会清掉我的预选，试走三手后原赛果不变', async (t) => {
  const [a, b] = await paired(t, [390, 844]);
  await localRecord(a);
  await a.reload();
  await a.tap('back');
  await a.tap('tab-archive');
  await a.tap(/^record-/);
  await a.tap('replay-more');
  await a.tap('sheet-3');
  await a.answer();
  await b.reload();
  await b.tap('home-mail');
  await b.stone('L8');
  await a.stone('D3');
  await a.tap('letter-main');
  await b.reload();
  assert.ok(b.buttons.some((x) => x.id === 'letter-main'));
  await b.tap('letter-main');
  await a.reload();
  assert.match(a.text, /L8/);
  await a.tap('letter-main');
  await a.tap('sheet-0');
  await b.reload();
  for (const point of ['A1', 'A2', 'B1']) {
    const phone = [a, b].find((p) => /你来接着下/.test(p.text));
    assert.ok(phone, '可以试走');
    await phone.stone(point);
    await phone.tap('letter-main');
    await a.reload();
    await b.reload();
  }
  assert.match(a.text, /已试走/);
  await a.tap('letter-main');
  await a.tap('back');
  assert.match(a.text, /共 1 局/);
});

test('两人互发配对卡并同时申请，自动留下一份待核对申请，避免两边来回找新卡', async (t) => {
  const [a, b] = await phones(t);
  await a.tap('home-邀请另一半');
  await b.tap('home-邀请另一半');
  await Promise.all([a.open(b.cards[0]), b.open(a.cards[0])]);
  await Promise.all([a.tap('pair-primary'), b.tap('pair-primary')]);
  await Promise.all([a.reload(), b.reload()]);
  const host = [a, b].find((c) => c.text.includes('确认是 TA'));
  const guest = [a, b].find((c) => c.text.includes('等对方确认'));
  assert.ok(host && guest, '一边核对、一边等待');
  await host.tap('pair-primary');
  await host.answer();
  await guest.reload();
  assert.match(a.text, /一起下棋/);
  assert.match(b.text, /一起下棋/);
});

test('从微信打开配对卡不打断正在下的同屏棋，回到棋室再查看原邀请', async (t) => {
  const [a, b] = await phones(t);
  await a.tap('home-邀请另一半');
  await b.tap('resume-local');
  await b.tap('mode-slow');
  await b.stone('F7');
  b.events.Hide();
  await b.open(a.cards[0]);
  assert.match(b.text, /再点此处落子/);
  await b.stone('F7');
  await b.tap('back');
  await b.reload();
  assert.match(b.text, /我想加入/);
  await b.tap('pair-primary');
  assert.match(b.text, /等对方确认/);
});

test('写棋盘来信时点开对方约棋卡，已画好的七颗和答案仍能寄出', async (t) => {
  const [a, b] = await paired(t, [390, 844]);
  for (const id of ['open-plays', 'mailbox', 'letter-draw', 'post-start']) await b.tap(id);
  for (const point of ['A1', 'B1', 'C1', 'D1', 'E1', 'F1', 'G1']) await b.stone(point);
  await b.tap('letter-main');
  await b.answer(true, '窗边的小船');
  await a.tap('home-一起下棋');
  await a.tap('send-again');
  b.events.Hide();
  await b.open(a.cards.at(-1));
  assert.match(b.text, /寄给/);
  await b.tap('letter-main');
  await a.reload();
  await a.tap('home-mail');
  assert.match(a.text, /问/);
  assert.doesNotMatch(a.text, /窗边的小船/);
});

test('经典双机断线时预选只留在本机，恢复后再次确认才能送出', async (t) => {
  const [a, b] = await paired(t, [375, 667]);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  await a.tap('time-slow');
  await a.tap('home-一起下棋');
  await b.reload();
  await b.tap('home-同意开局');
  await a.reload();
  await a.reload();
  await b.reload();
  now += 3100;
  await a.reload();
  await b.reload();
  await a.reload();
  const mine = [a, b].find((c) => c.text.includes('点选交叉点'));
  assert.ok(mine, '双方在棋盘上才开局');
  const other = mine === a ? b : a;
  mine.events.NetworkStatusChange({ isConnected: false });
  await mine.stone('G9');
  await mine.stone('G9');
  await other.reload();
  assert.match(other.text, /等对方落子/);
  assert.match(mine.text, /重新连接后再确认/);
  await mine.reload();
  assert.match(mine.text, /再点此处落子/);
  await mine.stone('G9');
  await other.reload();
  assert.match(other.text, /点选交叉点/);
});

test('对方也在写信时，先收到的一封可先读，我的草稿留在本次打开内', async (t) => {
  const [a, b] = await paired(t, [390, 844]);
  for (const phone of [a, b]) {
    for (const id of ['open-plays', 'mailbox', 'letter-draw', 'post-start']) await phone.tap(id);
    for (const point of ['A1', 'B2', 'C3', 'D4', 'E5', 'F6', 'G7']) await phone.stone(point);
    await phone.tap('letter-main');
    await phone.answer(true, phone === a ? '山间小路' : '猫咪的尾巴');
  }
  await a.tap('letter-main');
  await b.reload();
  assert.match(b.text, /先看来信/);
  await b.tap('letter-main');
  await b.answer();
  assert.match(b.text, /问一个问题/);
  assert.doesNotMatch(b.text, /山间小路/);
  await b.tap('letter-menu');
  await b.tap('sheet-2');
  await b.answer();
  assert.match(b.text, /草稿/);
  await b.tap('letter-draw');
  await b.tap('post-start');
  assert.match(b.text, /猫咪的尾巴/);
  await b.tap('letter-main');
  await a.reload();
  assert.match(a.text, /等你回信/);
  await a.tap('mail-current');
  assert.match(a.text, /问一个问题/);
  assert.doesNotMatch(a.text, /猫咪的尾巴/);
});

test('最后一封信可单独修改第二个点的话，寄出前可完整核对', async (t) => {
  const [a] = await phones(t, 1, [375, 667]);
  for (const id of ['open-plays', 'mailbox', 'letter-note', 'post-start']) await a.tap(id);
  await a.stone('B2');
  await a.stone('D4');
  await a.tap('letter-main');
  await a.answer(true, '第一句');
  await a.answer(true, '打错了');
  await a.tap('letter-left');
  assert.match(a.text, /修改 D4/);
  await a.tap('sheet-1');
  await a.answer(true, '第二句');
  await a.tap('letter-check');
  assert.match(a.modals[0].content, /B2.*第一句/);
  assert.match(a.modals[0].content, /D4.*第二句/);
  assert.doesNotMatch(a.modals[0].content, /打错了/);
});

test('不约而同两次相遇点亮两盏灯，达到同轮双赢时给两人同样的纪念', async (t) => {
  const [a, b] = await paired(t);
  await invite(a, b, 'sync');
  for (const [round, point] of ['A1', 'B2', 'C3', 'D4', 'E5'].entries()) {
    await Promise.all([a.stone(point), b.stone(point)]);
    await Promise.all([a.tap('duet-confirm'), b.tap('duet-confirm')]);
    await a.reload();
    await b.reload();
    if (round === 0) assert.match(a.text, /点灯 1 ?\/ ?2/);
    if (round === 1) assert.match(b.text, /两盏已亮/);
    if (round < 4) {
      await a.tap('duet-confirm');
      await b.tap('duet-confirm');
      await a.reload();
    }
  }
  for (const phone of [a, b]) {
    assert.match(phone.text, /两个人一起赢了/);
    assert.match(phone.text, /一起点灯.*成功/);
  }
});

test('同屏第三关离开后回到一起玩，接着上次未完成的关卡，独练进度单独计算', async (t) => {
  const [a] = await phones(t, 1, [390, 844]);
  for (const id of ['open-plays', 'play-bridge', 'bridge-2', 'begin-play']) await a.tap(id);
  await a.stone('D5');
  await a.tap('duet-confirm');
  await a.tap('duet-back');
  await a.tap('back');
  assert.match(a.text, /接着第 3 关/);
  await a.tap('scope-solo');
  assert.doesNotMatch(a.text, /接着第 3 关/);
  await a.tap('scope-local');
  await a.tap('play-bridge');
  assert.match(a.text, /接着/);
  await a.tap('begin-play');
  assert.match(a.text, /3\s*\/\s*5/);
  assert.match(a.text, /落白棋/);
});

test('预览另一张配对卡后返回，发给原申请人的关卡和有效期仍正确', async (t) => {
  const [a, b, c] = await phones(t, 3, [390, 844]);
  for (const id of ['open-plays', 'scope-remote', 'play-bridge', 'bridge-2', 'begin-play', 'pair-primary'])
    await a.tap(id);
  for (const id of ['open-plays', 'scope-remote', 'play-sync', 'begin-play', 'pair-primary']) await c.tap(id);
  await a.open(c.cards[0]);
  assert.match(a.text, /不约而同/);
  await a.tap('back');
  await b.open(a.cards[0]);
  await b.tap('pair-primary');
  await a.reload();
  await a.tap('home-核对申请');
  await a.tap('pair-primary');
  assert.match(a.modals[0].content, /连心桥.*3/);
  assert.doesNotMatch(a.modals[0].content, /不约而同/);
  await a.answer();
  await b.reload();
  assert.match(b.text, /连心桥.*3/);
});

test('同一人重发两种玩法，另一半打开较早那张，核对页和配对后的赴约都跟随点开的卡片', async (t) => {
  const [a, b] = await phones(t, 2, [390, 844]);
  for (const id of [
    'open-plays',
    'scope-remote',
    'play-bridge',
    'bridge-3',
    'begin-play',
    'pair-primary',
    'back',
    'back',
    'play-sync',
    'begin-play',
    'pair-primary',
  ])
    await a.tap(id);
  assert.match(a.cards[1].title, /不约而同/);
  await b.open(a.cards[0]);
  await b.tap('pair-primary');
  await a.reload();
  assert.match(a.text, /连心桥.*4/);
  await a.tap('pair-primary');
  assert.match(a.modals[0].content, /连心桥.*4/);
  await a.answer();
  await b.reload();
  assert.match(b.text, /连心桥.*4/);
});

test('邀请人切回微信后，申请人能主动提醒核对。卡片不含核对码，旧提醒不会核准下一份', async (t) => {
  const [a, b, c] = await phones(t, 3, [390, 844]);
  await a.tap('home-邀请另一半');
  a.events.Hide();
  await b.open(a.cards[0]);
  await b.tap('pair-primary');
  assert.match(b.text, /微信提醒 TA/);
  const pin = b.text.split('两边核对码\n')[1].split('\n')[0].replace(/ /g, '');
  await b.tap('pair-primary');
  const reminder = b.cards[0];
  assert.match(reminder.title, /核对/);
  assert.deepEqual(Array.from(new URLSearchParams(reminder.query).keys()), ['review']);
  assert.ok(!reminder.title.toUpperCase().includes(pin));
  await a.open(reminder);
  assert.match(a.text, /确认是 TA/);
  assert.ok(a.text.replace(/ /g, '').includes(pin));
  assert.equal(a.modals.length, 0);
  await a.tap('back');
  await b.tap('withdraw-join');
  await b.answer();
  await c.open(a.cards[0]);
  await c.tap('pair-primary');
  a.events.Hide();
  await a.open(reminder);
  assert.doesNotMatch(a.text, /确认是 TA/);
  assert.match(a.text, /核对申请/);
  assert.match(a.messages.at(-1), /已结束/);
});

test('小屏关键一手能跟着走，演示只帮预选，手动确认后解释旧子移走的结果', async (t) => {
  const [a] = await phones(t, 1);
  for (const id of ['open-plays', 'play-tide', 'example-0']) await a.tap(id);
  assert.match(a.text, /跟着走/);
  await a.tap('duet-aux');
  assert.match(a.text, /先移走 C5.*落 G5/);
  assert.match(a.text, /落在 G5/);
  await a.tap('duet-confirm');
  assert.match(a.text, /C5.*四颗/);
  await a.tap('duet-aux');
  assert.match(a.text, /跟着走/);
  await a.tap('duet-back');
  await a.tap('example-1');
  await a.tap('duet-aux');
  assert.match(a.text, /先移走 B2.*落 G5/);
  await a.tap('duet-confirm');
  assert.match(a.text, /赢了/);
  assert.match(a.text, /B2.*五/);
});

test('一盘同屏棋谱还没收到上传回执，另一半的约棋卡也能立即打开', async (t) => {
  const [a, b] = await paired(t, [390, 844]);
  const delayed = a.hold('pushLocal');
  await localRecord(a);
  await a.tap('back');
  await b.tap('home-一起下棋');
  await b.tap('send-again');
  a.events.Hide();
  await a.open(b.cards.at(-1));
  assert.match(a.text, /同意开局/);
  await a.tap('home-同意开局');
  await b.reload();
  assert.match(a.text, /待开局/);
  assert.match(b.text, /待开局/);
  delayed();
  await frame();
});

test('旧版已经配对的同屏棋谱升级后仍按原棋室补传，冷启动时不丢回放', async (t) => {
  const [a, b] = await paired(t);
  await a.restart(null, (cache) => {
    const id = 'local-upgrade-001';
    cache.records[id] = {
      id,
      black: 0,
      source: 'local',
      mode: 'slow',
      turn: 1,
      ended: Date.now(),
      winner: 0,
      reason: '认输',
      moves: [{ i: 112, color: 1 }],
      startPly: 0,
    };
    cache.pending = [id];
  });
  await a.reload();
  await b.reload();
  await b.tap('tab-archive');
  assert.match(b.text, /1 手/);
  await b.tap(/^record-/);
  assert.match(b.text, /整局回放/);
});

test('配对前同屏传到一半的信在本机保留，完成后只进入这部手机的往来', async (t) => {
  const [a, b] = await phones(t, 2, [390, 844]);
  for (const id of ['open-plays', 'mailbox', 'letter-save', 'post-start', 'post-example']) await b.tap(id);
  await b.answer();
  await b.stone('L8');
  await b.tap('letter-main');
  await b.tap('back');
  await a.tap('home-邀请另一半');
  await b.restart(a.cards[0]);
  await b.tap('pair-primary');
  await b.tap('pair-primary');
  await a.restart(b.cards[0]);
  await a.tap('pair-primary');
  await a.answer();
  await b.restart();
  for (const phone of [a, b]) {
    await phone.tap('open-plays');
    await phone.tap('mailbox');
    assert.ok(!phone.buttons.some((x) => x.id === 'mail-current'));
    await phone.tap('box-local');
  }
  assert.ok(!a.buttons.some((x) => x.id === 'mail-current'));
  await b.tap('mail-current');
  await b.tap('post-take');
  await b.stone('L8');
  await b.tap('letter-main');
  assert.match(b.text, /一起守住/);
  await b.tap('letter-main');
  await b.tap('post-archive');
  assert.match(b.text, /换边救场/);
  await a.reload();
  await a.tap('post-archive');
  assert.doesNotMatch(a.text, /换边救场/);
});

test('小屏 15 路拖动时能看到局部坐标，抬手仍预选，可用大按钮确认或取消', async (t) => {
  const [a] = await phones(t, 1);
  await a.tap('resume-local');
  await a.tap('mode-slow');
  const start = a.cell('H8'),
    end = a.cell('J9');
  a.events.TouchStart({ touches: [start] });
  a.events.TouchMove({ touches: [end] });
  assert.ok(a.text.split('\n').includes('J9'));
  a.events.TouchEnd({ changedTouches: [end] });
  await frame();
  assert.match(a.text, /落在 J9/);
  assert.match(a.text, /再点此处落子/);
  assert.ok(a.buttons.find((x) => x.id.startsWith('place-') && x.h >= 44));
  await a.tap('clear');
  assert.doesNotMatch(a.text, /落在 J9/);
  await a.stone('A1', 'O15');
  await a.tap(/^place-/);
  await a.stone('O15');
  assert.doesNotMatch(a.text, /落在 O15/);
  await a.stone('H8');
  await a.tap(/^place-/);
  await a.tap('game-menu');
  await a.tap('sheet-1');
  await a.answer();
  assert.match(a.text, /2 手/);
});

test('切回前台不等上一趟卡住的同步，先显示最新申请，迟到的旧回包不能把申请抹掉', async (t) => {
  const [a, b] = await phones(t);
  await a.tap('home-邀请另一半');
  const release = a.hold('sync', true);
  await a.reload();
  a.events.Hide();
  await b.open(a.cards[0]);
  await b.tap('pair-primary');
  await b.tap('pair-primary');
  await a.open(b.cards[0]);
  assert.match(a.text, /确认是 TA/);
  release();
  await frame();
  assert.match(a.text, /确认是 TA/);
  await a.tap('pair-primary');
  await a.answer();
  await b.reload();
  assert.match(b.text, /一起下棋/);
});

test('配对卡、核对提醒、右上角分享与邀约统一使用静态封面，分享数据中不出现核对码和棋面', async (t) => {
  const [a, b] = await phones(t);
  await a.tap('home-邀请另一半');
  await b.open(a.cards[0]);
  await b.tap('pair-primary');
  await b.tap('pair-primary');
  await a.reload();
  const pin = b.text.split('两边核对码\n')[1].split('\n')[0].replace(/ /g, '');
  const cards = [a.cards[0], b.cards[0], b.events.ShareAppMessage()];
  await a.tap('home-核对申请');
  await a.tap('pair-primary');
  await a.answer();
  await b.reload();
  await a.tap('home-一起下棋');
  await a.tap('send-again');
  cards.push(a.events.ShareAppMessage(), a.cards.at(-1));
  for (const card of cards) {
    assert.equal(card.imageUrl, 'images/invite.jpg');
    assert.ok(!('imageUrlId' in card));
    assert.doesNotMatch(JSON.stringify(card), /moves|position|secret|board=|pin=/i);
    assert.ok(!card.title.toUpperCase().includes(pin));
  }
});

test('接近本地单条存储上限时仍可开局和重启，一次保存被拒也能恢复上次落子和旧谱', async (t) => {
  const [a] = await phones(t, 1, [390, 844]);
  await a.tap('settings');
  await a.tap('settings-feedback');
  await a.restart(null, (cache) => {
    const sample = Array.from({ length: 180 }, (_, i) => ({ i, color: (i % 2) + 1 }));
    for (let n = 0; n < 268; n++) {
      const id = 'local-handset-' + n;
      cache.records[id] = {
        id,
        personal: true,
        source: 'local',
        mode: 'slow',
        black: n % 2,
        started: Date.now() - 1000 - n,
        ended: Date.now() - n,
        moves: sample,
        winner: null,
        reason: '双方和棋',
        startPly: 0,
      };
    }
    while (Buffer.byteLength(JSON.stringify(cache)) > 1048576)
      delete cache.records[Object.keys(cache.records).at(-1)];
    const n = 1048576 - Buffer.byteLength(JSON.stringify(cache)) - 50;
    if (n > 0) cache.records['local-handset-0'].remark = 'x'.repeat(n);
  });
  await a.tap('resume-local');
  await a.tap('mode-slow');
  await a.stone('H8');
  await a.tap(/^place-/);
  a.rejectSave();
  await a.stone('G7');
  await a.tap(/^place-/);
  await a.restart();
  await a.tap('resume-local');
  await a.stone('H8');
  assert.doesNotMatch(a.text, /落在 H8/);
  await a.stone('G7');
  assert.match(a.text, /落在 G7/);
  await a.tap('back');
  await a.tap('tab-archive');
  assert.match(a.text, /180 手/);
});

test('本机存储写满了也能在两端完成配对和约棋，真实网络状态不误报成断线', async (t) => {
  const [a, b] = await phones(t, 2, [390, 844]);
  await a.tap('home-邀请另一半');
  await b.open(a.cards[0]);
  await b.tap('pair-primary');
  await a.reload();
  await a.tap('home-核对申请');
  await a.tap('pair-primary');
  a.rejectSave();
  b.rejectSave();
  await a.answer();
  await b.reload();
  assert.match(a.text, /一起下棋/);
  assert.match(b.text, /一起下棋/);
  assert.doesNotMatch(b.text, /联系不上棋室/);
  await a.tap('home-一起下棋');
  await b.reload();
  assert.match(b.text, /同意开局/);
});

test('短屏显示完整的问题、回答和拆信内容，较长的情话不截掉句尾', async (t) => {
  const [a, b] = await paired(t);
  const message = '第一次在杭州西湖边牵手去看雪，转角的梅树下还有一只小猫。';
  const question = '那一天是不是在江南，散步时遇到会撒娇的小动物的那个下雪天？';
  const guess = '我猜你画的是我们第一次牵手散步的小路，想起一起拍的那张照片。';
  await a.tap('open-plays');
  await a.tap('mailbox');
  await a.tap('letter-draw');
  await a.tap('post-start');
  for (const point of ['B3', 'C3', 'D4', 'E5', 'F4', 'G3', 'H3']) await a.stone(point);
  await a.tap('letter-main');
  await a.answer(true, message);
  await a.tap('letter-main');
  await b.reload();
  await b.tap('home-mail');
  await b.tap('letter-main');
  await b.answer(true, question);
  await b.tap('letter-main');
  await a.reload();
  assert.ok(a.text.replace(/\s/g, '').includes(question));
  await a.tap('letter-no');
  await a.tap('letter-main');
  await b.reload();
  assert.ok(b.text.replace(/\s/g, '').includes(question + '不是'));
  await b.tap('letter-main');
  await b.answer(true, guess);
  await b.tap('letter-main');
  await a.reload();
  for (const phone of [a, b]) {
    assert.ok(phone.text.replace(/\s/g, '').includes(message));
    assert.ok(phone.text.replace(/\s/g, '').includes(guess));
    assert.ok(phone.buttons.some((b) => b.id === 'letter-main' && b.h >= 44));
  }
});

test('同一个人先后发出选关卡和普通配对卡，实际点开的普通卡不会夹带上一次的约棋', async (t) => {
  const [a, b] = await phones(t, 2, [390, 844]);
  await a.tap('home-邀请另一半');
  const plain = a.cards[0];
  for (const id of ['open-plays', 'scope-remote', 'play-bridge', 'bridge-3', 'begin-play', 'pair-primary'])
    await a.tap(id);
  await b.open(a.cards[1]);
  assert.match(b.text, /连心桥.*4/);
  await b.open(plain);
  assert.doesNotMatch(b.text, /连心桥/);
  await b.tap('pair-primary');
  await a.reload();
  await a.tap('pair-primary');
  assert.doesNotMatch(a.modals[0].content, /连心桥/);
  await a.answer();
  await b.reload();
  assert.match(b.text, /一起下棋/);
});

test('同一码从选关改成普通配对后，邀请人回到棋室不会被带进上一张卡的选关页', async (t) => {
  const [a, b] = await phones(t, 2);
  await a.tap('home-邀请另一半');
  const plain = a.cards[0];
  for (const id of ['open-plays', 'scope-remote', 'play-bridge', 'bridge-3', 'begin-play', 'pair-primary'])
    await a.tap(id);
  await b.open(plain);
  await b.tap('pair-primary');
  await a.reload();
  await a.tap('pair-primary');
  await a.answer();
  assert.match(a.text, /一起下棋/);
  assert.doesNotMatch(a.text, /第 4 关/);
});

test('有待核对的申请再打开别人的配对卡时，先展示原核对码和撤回入口', async (t) => {
  const [a, b, c] = await phones(t, 3);
  await a.tap('home-邀请另一半');
  await c.tap('home-邀请另一半');
  await b.open(a.cards[0]);
  await b.tap('pair-primary');
  const code = b.text.split('两边核对码\n')[1].split('\n')[0];
  await b.tap('back');
  await b.open(c.cards[0]);
  assert.ok(b.text.includes('两边核对码\n' + code));
  assert.match(b.text, /撤回我的申请/);
  await b.tap('withdraw-join');
  await b.answer();
  await b.open(c.cards[0]);
  assert.match(b.text, /我想加入/);
});

test('320 宽配对卡上关卡与剩余时间同屏完整显示', async (t) => {
  const [a, b] = await phones(t, 2);
  for (const id of ['open-plays', 'scope-remote', 'play-bridge', 'bridge-3', 'begin-play', 'pair-primary'])
    await a.tap(id);
  await b.open(a.cards[0]);
  assert.match(b.text, /连心桥.*第 4 关.*余 \d+ 分钟/);
});

test('同一账号另一台设备已经重新配对，旧设备回前台时收起上一间棋室的回放', async (t) => {
  const [a, b, second, c] = await phones(t, 4, [390, 844], [0, 1, 0, 2]);
  async function bind(owner, guest) {
    await owner.tap('home-邀请另一半');
    await guest.open(owner.cards[0]);
    await guest.tap('pair-primary');
    await owner.reload();
    await owner.tap('home-核对申请');
    await owner.tap('pair-primary');
    await owner.answer();
    await guest.reload();
    assert.match(guest.text, /一起下棋/);
  }
  await bind(a, b);
  await localRecord(a);
  await a.tap('replay-result');
  assert.ok(a.buttons.some((k) => k.id === 'replay-toggle'));
  a.events.Hide();
  await b.tap('settings');
  await b.tap('unbind');
  await b.answer();
  await second.reload();
  await bind(c, second);
  a.events.Show({});
  await frame();
  assert.ok(!a.buttons.some((k) => k.id === 'replay-toggle'), '不可沿用原配对的回放页');
  assert.match(a.text, /一起下棋/);
  await a.tap('tab-archive');
  assert.ok(!a.buttons.some((k) => k.id.startsWith('record-')));
});
