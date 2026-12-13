'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { phones, frame } = require('./phones');
async function pair(t) {
  const [a,b] = await phones(t);
  await a.tap('home-邀请另一半');
  await b.open(a.cards[0]);
  await b.tap('pair-primary');
  await a.reload();
  await a.tap('home-核对申请');
  await a.tap('pair-primary');
  await a.answer();
  await b.reload();
  return [a,b];
}
function press(phone, id) {
  const b = phone.app.view.buttons.find(button => button.id === id);
  assert.ok(b, id);
  const point = {x: b.x + b.w / 2, y: b.y + b.h / 2};
  phone.events.TouchStart({touches:[point]});
  return async () => { phone.events.TouchEnd({changedTouches:[point]}); await frame(); };
}
test('按住同意时邀约被换成另一份，松手不会接受新邀约', async t => {
  const [a,b] = await pair(t);
  await a.tap('home-一起下棋');
  await b.reload();
  const release = press(b,'home-同意开局');
  await a.tap('withdraw-offer');
  await a.tap('time-blitz');
  await a.tap('home-一起下棋');
  await b.reload();
  await release();
  assert.match(b.text, /同意开局/);
  assert.ok(!b.app.room.game);
});

test('未变化的心跳不重绘，断线、恢复和邀约到达立即更新', async t => {
  const [a,b] = await pair(t);
  const view = b.app.view, paint = view.render.bind(view);
  let count = 0;
  view.render = app => { count++; paint(app); };
  await b.reload();
  await b.reload();
  assert.equal(count,0);
  b.events.NetworkStatusChange({isConnected:false});
  assert.match(b.text,/重连|重新连接/);
  await b.reload();
  assert.doesNotMatch(b.text,/重连|重新连接/);
  await a.tap('home-一起下棋');
  await b.reload();
  assert.match(b.text,/同意开局/);
});

test('同格细移只需一次放大绘制，松手不提交', async t => {
  const [a] = await phones(t,1);
  a.app.startLocal();
  const view = a.app.view, paint = view.render.bind(view);
  let count = 0;
  view.render = app => { count++; paint(app); };
  a.events.TouchStart({touches:[a.cell('H8')]});
  const dest = a.cell('I8');
  for (let n=0;n<500;n++) a.events.TouchMove({touches:[{...dest,x:dest.x+n%3}]});
  a.events.TouchEnd({changedTouches:[dest]});
  assert.equal(count,3);
  assert.equal(a.app.currentGame().moves.length,0);
  assert.match(a.text,/落在 I8/);
});

test('准备后换页，迟到的再战回执不能劫持棋谱', async t => {
  const [a,b] = await pair(t);
  await a.tap('time-slow');
  await a.tap('home-一起下棋');
  await b.reload();
  await b.tap('home-同意开局');
  await a.reload();
  await b.reload();
  await a.reload();
  await b.reload();
  const time = Date.now() + 3100;
  t.mock.method(Date,'now',()=>time);
  await a.reload();
  await b.reload();
  await a.reload();
  assert.ok(!a.app.room.game.arrivals);
  await a.app.act('resign',{game:a.app.room.game.id});
  await b.reload();
  await frame();
  await b.app.setReady(b.app.room.nextRound,true);
  const release = a.hold('rematchReady');
  const sending = a.app.setReady(a.app.room.nextRound,true);
  await frame();
  a.app.go('archive');
  release();
  await sending;
  assert.equal(a.app.page,'archive');
  assert.ok(a.app.room.game);
});

test('较晚返回的同室快照缺版本或对局字段时，不得清掉已确认的邀约', async t => {
  const [a,b] = await pair(t);
  await a.tap('home-一起下棋');
  await b.reload();
  const id = b.app.room.offer.id;
  for (const change of [
    r => { delete r.revision; r.offer = null; },
    r => { r.game = {moves:[]}; r.offer = null; },
    r => { r.game = {id:'broken', moves:[null], turn:1, black:0}; r.offer = null; },
    r => { r.nextRound = {after:'bad'}; r.offer = null; },
  ]) {
    b.network.send = async (data, next) => {
      const reply = await next();
      if (data.action === 'sync') change(reply.result);
      return reply;
    };
    await b.reload();
    assert.equal(b.app.room.offer?.id, id);
    assert.ok(b.app.cloudError);
  }
  b.network.send = (_,next) => next();
  await b.reload();
  assert.equal(b.app.cloudError,'');
});

test('只发一次普通落子，遗漏回执时先显示待核对，再以同步恢复', async t => {
  const [a,b] = await pair(t);
  let now = Date.now();
  t.mock.method(Date,'now',()=>now);
  await a.tap('time-slow');
  await a.tap('home-一起下棋');
  await b.reload();
  await b.tap('home-同意开局');
  for (const p of [a,a,b]) await p.reload();
  now += 3100;
  for (const p of [a,b,a]) await p.reload();
  const p = [a,b].find(c => c.app.room.game.turn === c.app.room.seat);
  let writes = 0;
  const release = p.hold('move');
  p.network.send = async ({action},next) => {
    if (action === 'move') { writes++; await next(); return null; }
    return next();
  };
  await p.stone('H8');
  await p.stone('H8');
  assert.match(p.text,/H8.*同步|同步.*H8/);
  await p.stone('H8');
  assert.equal(p.app.room.game.moves.length,0);
  await p.reload();
  release();
  await frame();
  assert.equal(writes,1);
  assert.equal(p.app.room.game.moves.length,1);
  assert.equal(p.app.pendingMove,null);
});

test('同室版本顺序模型，枚举四个并发响应的全部到达顺序', () => {
  const {accepts} = require('../minigame/js/room/room-connection');
  const data = [2,4,3,4].map((revision,n)=>({revision,number:n+1,roomId:'one'}));
  function walk(room, high, rest) {
    if (!rest.length) {
      assert.equal(room.revision,4);
      assert.equal(room.number,4);
      return;
    }
    for (const next of rest) {
      const use = accepts(room,next,next.number,high);
      const chosen = use ? next : room;
      assert.ok(chosen.revision >= room.revision);
      walk(chosen, use ? Math.max(next.number,high) : high, rest.filter(x=>x!==next));
    }
  }
  walk({roomId:'one',revision:0},0,data);
  assert.equal(accepts(data[3],{roomId:'two',revision:60},2,4),false);
});

test('常用尺寸首页直接进信箱，四种时限和本机入口不被底栏挡住', async t => {
  for (const size of [[320,568],[375,667],[390,844],[430,932],[768,1024]]) {
    const [a] = await phones(t,1,size);
    const v = a.app.view;
    for (const id of ['home-邀请另一半','open-plays','home-inbox','resume-local','computer','settings']) {
      const hit = v.buttons.find(b=>b.id===id);
      assert.ok(hit && hit.h>=44 && hit.y>=v.top-5 && hit.y+hit.h<=v.bottom-55,id+' '+size);
    }
    await a.tap('home-inbox');
    assert.equal(a.app.page,'mailbox');
    await a.tap('back');
    assert.equal(a.app.page,'home');
    await a.tap('home-邀请另一半');
    assert.doesNotMatch(a.text,/已送达|已收到|已读/);
  }
  const [a] = await pair(t);
  for (const id of ['blitz','classic','timed45','slow']) {
    await a.tap('time-'+id);
    assert.equal(a.app.preferredMode,id);
  }
});

test('横向划过关卡可选关，竖向滚动不误换，未确认不开局', async t => {
  const [p] = await phones(t,1,[390,844]);
  await p.tap('open-plays');
  await p.tap('play-bridge');
  const center = id => {
    const b = p.app.view.buttons.find(b=>b.id===id);
    return {x:b.x+b.w/2,y:b.y+b.h/2};
  };
  await p.gesture(center('bridge-0'), center('bridge-3'));
  assert.equal(p.app.together.level,3);
  const first = center('bridge-0');
  await p.gesture(first,{...first,y:first.y-60});
  assert.equal(p.app.together.level,3);
  assert.equal(p.app.page,'playDetail');
});

test('收藏回执丢失，只读核对当前手数；没有写入时不能报成功', async t => {
  const [a] = await pair(t);
  await a.tap('resume-local');
  await a.tap('mode-slow');
  for (const pt of ['H8','H9','I8','I9','J8','J9','K8','K9','L8']) {
    await a.stone(pt); await a.stone(pt);
  }
  await a.reload();
  await a.tap('back');
  await a.tap('tab-archive');
  await a.tap(/^record-/);
  let count = 0;
  a.network.send = async ({action},next) => {
    if (action !== 'favorite') return next();
    if (!count++) await next();
    return null;
  };
  const mark = async point => {
    await a.stone(point);
    await a.tap('replay-more');
    await a.tap('sheet-1');
    await a.answer();
    await frame();
  };
  await mark('J8');
  assert.match(a.text,/收藏.*5/);
  assert.equal(count,1);
  a.messages.length = 0;
  await mark('H8');
  assert.doesNotMatch(a.messages.join(''),/已收藏/);
  assert.equal(a.app.record.saved,5);
  assert.equal(count,2);
});

test('写到一半返回可继续，重启不在本机留下异地草稿', async t => {
  const [a] = await pair(t);
  for (const id of ['home-inbox','letter-draw','post-start']) await a.tap(id);
  for (const point of ['A1','B2','C3','D4','E5','F6','G7']) await a.stone(point);
  await a.tap('letter-main');
  await a.answer(true,'夏天那片海');
  await a.tap('back');
  assert.equal(a.modals.length,0);
  assert.match(a.text,/草稿/);
  assert.doesNotMatch(a.text,/夏天那片海/);
  await a.tap('letter-draw');
  await a.tap('post-start');
  assert.match(a.text,/夏天那片海/);
  await a.tap('back');
  await a.restart(null, saved => assert.doesNotMatch(JSON.stringify(saved),/夏天那片海/));
  await a.tap('home-inbox');
  assert.doesNotMatch(a.text,/草稿/);
});

test('回忆能拖到任一帧，取消触控后不再跟手', async t => {
  const [a] = await phones(t,1);
  for (const id of ['open-plays','scope-local','play-bridge','begin-play']) await a.tap(id);
  for (const point of ['F5','E4']) {
    await a.stone(point);
    await a.tap('duet-confirm');
  }
  await a.tap('duet-replay');
  const bar = a.app.view.buttons.find(b=>b.id==='memory-track');
  assert.ok(bar);
  const at = fraction => ({x:bar.x+bar.w*fraction,y:bar.y+bar.h/2});
  await a.gesture(at(1),at(.5));
  assert.equal(a.app.together.index,1);
  a.events.TouchStart({touches:[at(0)]});
  a.events.TouchCancel();
  a.events.TouchEnd({changedTouches:[at(1)]});
  assert.equal(a.app.together.index,0);
});

test('断网后旧邀约回执能更新事实，不能清除重连提示或触发分享', async t => {
  const [a,b] = await pair(t);
  b.events.Hide();
  await a.reload();
  const release = a.hold('offer');
  await a.tap('home-一起下棋');
  const count = a.cards.length;
  a.events.NetworkStatusChange({isConnected:false});
  release();
  await frame();
  assert.ok(a.app.room.offer);
  assert.match(a.text,/重连/);
  assert.equal(a.cards.length,count);
  await a.reload();
  assert.match(a.text,/微信提醒 TA/);
});

test('长昵称同名时仍能区分我和对方，动效设置重启保留', async t => {
  const [a,b] = await pair(t);
  for (const p of [a,b]) await p.app.act('profile',{name:'特别特别长的同一个昵称'});
  await a.reload();
  for (const p of [a,b]) {
    assert.match(p.text,/（我）/);
    await p.tap('settings');
    await p.tap('settings-motion');
    await p.restart();
    assert.equal(p.app.storage.motion,false);
  }
});

test('反复点同一盘棋谱合并读取，离开后旧请求不弹失败', async t => {
  const [a] = await pair(t);
  let reads = 0, release;
  const wait = new Promise(resolve=>{release=resolve;});
  a.network.send = async ({action},next) => {
    if (action !== 'record') return next();
    reads++;
    await wait;
    return {result:{error:'找不到这盘棋'}};
  };
  a.app.go('archive');
  const one = a.app.openRecord('game-sample','replay');
  const two = a.app.openRecord('game-sample','replay');
  a.app.go('home');
  release();
  await Promise.all([one,two]);
  assert.equal(reads,1);
  assert.doesNotMatch(a.messages.join(''),/找不到/);
});

test('打开配对卡核对较慢，主动查看棋谱后留在棋谱，返回棋室再看卡', async t => {
  const [a,b] = await phones(t);
  await a.tap('home-邀请另一半');
  const release = b.hold('sync',true);
  await b.open(a.cards[0]);
  await b.tap('tab-archive');
  release();
  await frame();
  assert.equal(b.app.page,'archive');
  await b.tap('tab-home');
  await b.reload();
  assert.match(b.text,/我想加入/);
});

test('棋谱索引缺统计或日期时保留上次记录，回忆仍可打开', async t => {
  const [a] = await pair(t);
  await a.tap('tab-archive');
  const previous = a.app.history;
  for (const history of [{items:[],stats:{}},{...previous,items:[{id:'bad',ended:'not a date'}]}]) {
    a.network.send = ({action},next)=>action === 'history' ? {result:{history}} : next();
    await a.app.loadHistory();
    assert.equal(a.app.history,previous);
    assert.ok(a.buttons.some(b=>b.id==='history-retry'));
    assert.ok(a.buttons.some(b=>b.id==='together-memories'));
  }
});

test('按下同屏落子按钮时收到异地邀约，仍按原选点只落一颗', async t => {
  const [a,b] = await pair(t);
  a.app.startLocal();
  await a.stone('H8');
  const release = press(a,a.buttons.find(b=>b.id.startsWith('place-')).id);
  await b.tap('home-一起下棋');
  await a.reload();
  await release();
  assert.deepEqual(a.app.storage.local.moves,[{i:112,color:1}]);
  assert.ok(a.app.room.offer);
});

test('已预选的位置长按看放大镜，抬手仍不提交', async t => {
  const [a] = await phones(t,1);
  a.app.startLocal();
  await a.stone('H8');
  const cell = a.cell('H8');
  a.events.TouchStart({touches:[cell]});
  await new Promise(resolve=>setTimeout(resolve,190));
  assert.ok(a.text.split('\n').includes('H8'));
  a.events.TouchEnd({changedTouches:[cell]});
  assert.equal(a.app.currentGame().moves.length,0);
  await a.tap(/^place-/);
  assert.equal(a.app.currentGame().moves.length,1);
});
