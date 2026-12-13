'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { phones, frame } = require('./phones');
const issue = /(?:功能|当前操作)暂不可用|Cannot (?:read|destructure)|undefined|TypeError|reading 'result'/;
const checkToasts = (...clients) =>
  clients.forEach((client) => assert.doesNotMatch(client.messages.join('\n'), issue));
async function waitFor(predicate) {
  const start = Date.now();
  while (!predicate() && Date.now() - start < 1600) await new Promise((resolve) => setTimeout(resolve, 25));
  assert.ok(predicate(), '1.6 秒内没有出现预期的操作入口');
}
async function pair(t) {
  const [a, b] = await phones(t, 2, [390, 844]);
  await a.tap('home-邀请另一半');
  await b.open(a.cards[0]);
  await b.tap('pair-primary');
  await a.reload();
  await a.tap('home-核对申请');
  await a.tap('pair-primary');
  await a.answer();
  await b.reload();
  a.messages.length = b.messages.length = 0;
  return [a, b];
}
async function select(a, kind = 'bridge') {
  for (const id of ['open-plays', 'scope-remote', 'play-' + kind]) await a.tap(id);
}
test('一起玩 · 对方已收到邀约，原请求没有回执时不弹 result 异常，并可继续赴约', async (t) => {
  const [a, b] = await pair(t);
  await select(a);
  let hit = 0;
  a.network.send = async ({ action }, next) => {
    const reply = await next();
    if (action === 'duetInvite' && !hit++) return undefined;
    return reply;
  };
  await a.tap('begin-play');
  await b.reload();
  assert.equal(hit, 1);
  checkToasts(a, b);
  assert.match(a.text, /等.*赴约/);
  assert.deepEqual(a.messages, []);
  await b.tap('home-一起玩');
  await a.reload();
  assert.match(a.text, /你来落黑棋/);
});

function oldService(phone) {
  const actions = [];
  phone.network.send = async ({ action }, next) => {
    if (/^(duet|letter)/.test(action)) {
      actions.push(action);
      return { result: { error: '当前操作暂不可用' } };
    }
    const response = await next();
    if (response.result) {
      for (const key of ['playVersion', 'letterVersion', 'duet', 'bridges', 'mail', 'lastCommand', 'lastDuetOp'])
        delete response.result[key];
    }
    return response;
  };
  return {
    actions,
    update() {
      phone.network.send = (_, next) => next();
    },
  };
}
test('仅更新客户端 · 旧棋室不给无效邀请按钮，云端升级后原关卡可直接约、不必重新配对', async (t) => {
  const [a, b] = await pair(t);
  const old = oldService(a);
  await a.reload();
  await select(a);
  await a.tap('bridge-2');
  await a.tap('begin-play');
  checkToasts(a);
  assert.deepEqual(old.actions, []);
  assert.match(a.text, /异地玩法.*更新/);
  assert.match(a.text, /重新检查/);
  old.update();
  await a.tap('begin-play');
  assert.match(a.text, /邀请.*一起玩/);
  await a.tap('begin-play');
  await b.reload();
  assert.match(b.text, /连心桥.*3/);
  await b.tap('home-一起玩');
  await a.reload();
  assert.match(a.text, /3\s*\/\s*5/);
  checkToasts(a, b);
});

test('切换云端版本时，异地信箱和回忆不请求旧接口，普通邀约和同屏仍可用', async (t) => {
  const [a, b] = await pair(t);
  const old = oldService(a);
  await a.reload();
  await a.tap('open-plays');
  await a.tap('play-diary');
  await a.tap('back');
  await a.tap('mailbox');
  assert.match(a.text, /异地信箱.*更新/);
  await a.tap('post-archive');
  await a.tap('letter-draw');
  await a.tap('post-start');
  assert.match(a.text, /重新检查/);
  assert.deepEqual(old.actions, []);
  await a.tap('back');
  await a.tap('box-local');
  await a.tap('letter-draw');
  await a.tap('post-start');
  assert.match(a.text, /七颗棋/);
  await a.restart();
  await a.tap('home-一起下棋');
  await b.reload();
  assert.match(b.text, /同意开局/);
  checkToasts(a, b);
});

test('异地批准和落子 · 服务已提交但返回异常或空对象时，根据各自的最新回执继续', async (t) => {
  const [a, b] = await pair(t);
  await select(a);
  await a.tap('begin-play');
  await b.reload();
  let accepts = 0,
    moves = 0;
  b.network.send = async ({ action }, next) => {
    const reply = await next();
    if (action === 'duetAccept' && !accepts++)
      return { result: { code: 'ROOM_UNCONFIRMED', error: '暂未收到棋室确认，请刷新查看' } };
    return reply;
  };
  await b.tap('home-一起玩');
  await a.reload();
  assert.equal(accepts, 1);
  assert.match(b.text, /等 TA 落黑棋/);
  assert.doesNotMatch(b.messages.join(''), /刷新查看|未收到/);
  a.network.send = async ({ action }, next) => {
    const reply = await next();
    if (action === 'duetMove' && !moves++) return { result: {} };
    return reply;
  };
  await a.stone('F5');
  await a.tap('duet-confirm');
  assert.match(a.text, /等 TA 落白棋/);
  await b.reload();
  assert.equal(moves, 1);
  assert.match(b.text, /你来落白棋/);
  checkToasts(a, b);
});

test('刷新偶发空响应，重查成功再处理邀请卡，不错误提示已经结束，不丢失原关卡', async (t) => {
  const [a, b] = await pair(t);
  b.events.Hide();
  await frame();
  await a.reload();
  await select(a);
  await a.tap('bridge-4');
  await a.tap('begin-play');
  assert.ok(a.cards[1]);
  let reads = 0;
  b.network.send = async ({ action }, next) => (action === 'sync' && ++reads === 1 ? null : next());
  await b.open(a.cards[1]);
  assert.equal(reads, 2);
  assert.match(b.text, /连心桥.*5/);
  assert.doesNotMatch(b.messages.join(''), /已经结束|已失效/);
  await b.tap('home-一起玩');
  await a.reload();
  assert.match(b.text, /5\s*\/\s*5/);
  checkToasts(a, b);
});

test('旧服务、技术异常和空回执均不把原文弹给用户，拒绝的操作不伪造成成功，也不会擅自重发', async (t) => {
  const [a, b] = await pair(t);
  const cases = [
    [() => ({ result: { error: '此功能暂不可用' } }), /更新|重新检查/],
    [
      () => ({ result: { error: "Cannot read properties of undefined (reading 'result')" } }),
      /核对|刷新|确认|重试/,
    ],
    [
      () => {
        throw null;
      },
      /核对|刷新|确认|重试/,
    ],
    [() => ({ result: null }), /核对|刷新|确认|重试/],
  ];
  await select(a);
  for (const [reply, expect] of cases) {
    let writes = 0;
    a.messages.length = 0;
    a.network.send = async ({ action }, next) => {
      if (action !== 'duetInvite') return next();
      writes++;
      return reply();
    };
    await a.tap('begin-play');
    await waitFor(() => a.buttons.some((b) => b.id === 'begin-play'));
    assert.equal(writes, 1);
    checkToasts(a, b);
    assert.match(a.messages.join('\n'), expect);
    await b.reload();
    assert.doesNotMatch(b.text, /想和你一起玩/);
    await a.reload();
  }
  a.network.send = (_, next) => next();
  await a.tap('begin-play');
  await b.reload();
  assert.match(b.text, /想和你一起玩/);
});

test('TA 已经赴约、我的邀请还在路上时，先同步到的同一局直接开盘，迟到的响应不会退回棋室', async (t) => {
  const [a, b] = await pair(t);
  await select(a);
  const release = a.hold('duetInvite');
  await a.tap('begin-play');
  await b.reload();
  await b.tap('home-一起玩');
  await a.reload();
  assert.match(a.text, /你来落黑棋/);
  await a.stone('F5');
  await a.tap('duet-confirm');
  release();
  await frame();
  assert.match(a.text, /等 TA 落白棋/);
  await b.reload();
  assert.match(b.text, /你来落白棋/);
  assert.equal(a.cards.length, 1);
  checkToasts(a, b);
});

test('等待邀请回执时改为同屏或改选关卡，迟到的邀约不抢走当前页面也不打开分享', async (t) => {
  for (const change of ['scope-local', 'bridge-3']) {
    const [a, b] = await pair(t);
    b.events.Hide();
    await frame();
    await a.reload();
    await select(a);
    const release = a.hold('duetInvite');
    await a.tap('begin-play');
    await a.tap(change);
    release();
    await frame();
    assert.ok(a.buttons.some((x) => x.id === 'begin-play'));
    assert.equal(a.cards.length, 1);
    if (change === 'scope-local') assert.match(a.text, /一起搭桥/);
    else assert.match(a.text, /斜阳/);
    checkToasts(a, b);
  }
});

test('云端只回请求标记或残缺棋局时不覆盖已确认的棋盘，读可重试、写只核对一次', async (t) => {
  const [a, b] = await pair(t);
  await select(a);
  let writes = 0,
    reads = 0;
  a.network.send = async ({ action }, next) => {
    const res = await next();
    if (action === 'duetInvite') {
      writes++;
      return { result: { requestId: 'no-room' } };
    }
    if (action === 'sync') reads++;
    return res;
  };
  await a.tap('begin-play');
  assert.equal(writes, 1);
  assert.equal(reads, 1);
  assert.match(a.text, /等.*赴约/);
  await b.reload();
  await b.tap('home-一起玩');
  await a.reload();
  assert.match(a.text, /你来落黑棋/);
  await a.stone('F5');
  for (const key of ['position', 'ready', 'locked']) {
    let syncs = 0;
    a.network.send = async ({ action }, next) => {
      const res = await next();
      if (action === 'sync' && ++syncs === 1) delete res.result.duet[key];
      return res;
    };
    await a.reload();
    assert.equal(syncs, 2);
    assert.match(a.text, /你来落黑棋/);
  }
  await a.tap('duet-confirm');
  await b.reload();
  assert.match(b.text, /你来落白棋/);
  checkToasts(a, b);
});

test('异地情侣冷启动较慢时，先进入玩法仍默认异地，等棋室核实后才允许邀请', async (t) => {
  const [a, b] = await pair(t);
  const release = a.hold('sync');
  await a.restart();
  await a.tap('open-plays');
  await a.tap('play-bridge');
  assert.match(a.text, /正在连接你们的棋室/);
  await a.tap('begin-play');
  await b.reload();
  assert.doesNotMatch(b.text, /想和你一起玩/);
  release();
  await frame();
  assert.match(a.text, /邀请.*一起玩/);
  await a.tap('begin-play');
  await b.reload();
  assert.match(b.text, /想和你一起玩/);
  checkToasts(a, b);
});

test('对方不在线且微信分享打不开时，房间里已经创建的邀请可原样重发，不重复建局', async (t) => {
  const [a, b] = await pair(t);
  b.events.Hide();
  await frame();
  await a.reload();
  await select(a, 'sync');
  let calls = 0;
  a.network.send = ({ action }, next) => {
    if (action === 'duetInvite') calls++;
    return next();
  };
  const send = a.network.share;
  a.network.share = () => {
    throw new TypeError("Cannot read properties of undefined (reading 'result')");
  };
  await a.tap('begin-play');
  assert.match(a.text, /等.*赴约/);
  assert.match(a.messages.join('\n'), /邀约.*微信|微信.*邀约/);
  assert.doesNotMatch(a.messages.join('\n'), /棋室暂时没回应/);
  assert.equal(a.cards.length, 1);
  a.network.share = send;
  await a.tap('send-again');
  await a.tap('send-again');
  assert.equal(calls, 1);
  assert.equal(a.cards[1].query, a.cards[2].query);
  assert.match(a.cards[1].query, /^offer=offer-/);
  await b.open(a.cards[2]);
  await b.tap('home-一起玩');
  await a.reload();
  assert.match(a.text, /不约而同/);
  checkToasts(a, b);
});

test('从玩法配对，申请、绑定和赴约依次丢回执，保留同一关且不误报已有申请或已结束', async (t) => {
  const [a, b] = await phones(t, 2, [320, 568]);
  const lost = {};
  for (const c of [a, b])
    c.network.send = async ({ action }, next) => {
      const reply = await next();
      if (!['join', 'pairApprove', 'duetAccept'].includes(action)) return reply;
      lost[action] = (lost[action] || 0) + 1;
      return undefined;
    };
  await select(a);
  await a.tap('bridge-2');
  await a.tap('begin-play');
  await a.tap('pair-primary');
  await b.open(a.cards[0]);
  await b.tap('pair-primary');
  assert.match(b.text, /等对方确认/);
  assert.doesNotMatch(b.messages.join('\n'), /换卡|撤回|已结束|未收到/);
  const pin = b.text.split('两边核对码\n')[1].split('\n')[0];
  await a.reload();
  assert.ok(a.text.includes(pin));
  await a.tap('pair-primary');
  await a.answer();
  await b.reload();
  assert.match(b.text, /连心桥.*3/);
  await b.tap('home-一起玩');
  await a.reload();
  assert.match(a.text, /3\s*\/\s*5/);
  assert.match(b.text, /3\s*\/\s*5/);
  assert.deepEqual(lost, { join: 1, pairApprove: 1, duetAccept: 1 });
  checkToasts(a, b);
});

test('写入比第一次核对更晚到时，先等下一次同步，不在操作成功前一闪而过失败提示', async (t) => {
  const [a, b] = await pair(t);
  await select(a, 'tide');
  let pending,
    attempts = 0,
    checks = 0;
  a.network.send = async ({ action }, next) => {
    if (action === 'duetInvite') {
      attempts++;
      pending = next;
      return undefined;
    }
    const response = await next();
    if (action === 'sync' && pending) {
      const commit = pending;
      pending = null;
      checks++;
      await commit();
    }
    return response;
  };
  await a.tap('begin-play');
  await b.reload();
  assert.match(b.text, /八子流转/);
  await waitFor(() => /等.*赴约/.test(a.text));
  assert.equal(attempts, 1);
  assert.equal(checks, 1);
  assert.deepEqual(a.messages, []);
  assert.match(a.text, /等.*赴约/);
  await b.tap('home-一起玩');
  await a.reload();
  assert.match(a.text, /八子流转/);
  checkToasts(a, b);
});

test('信箱和回忆收到缺少内容的响应时保留重试入口，回到棋室仍能赴约', async (t) => {
  const [a, b] = await pair(t);
  a.network.send = async ({ action }, next) => {
    if (action === 'letterList') return { result: { requestId: 'broken' } };
    if (action === 'duetHistory') return { result: { items: [{ id: 'partial', kind: 'bridge', ended: 1 }] } };
    return next();
  };
  await a.tap('open-plays');
  await a.tap('mailbox');
  await a.tap('post-archive');
  assert.match(a.text, /重试/);
  await a.tap('back');
  await a.tap('back');
  await a.tap('play-diary');
  assert.match(a.text, /重试/);
  a.network.send = (_, next) => next();
  await a.tap('reload-memories');
  assert.match(a.text, /第一份回忆/);
  await a.tap('back');
  await a.tap('mailbox');
  await a.tap('post-archive');
  assert.match(a.text, /读完的信/);
  await select(b, 'tide');
  await b.tap('begin-play');
  await a.reload();
  await a.tap('back');
  await a.tap('back');
  await a.tap('play-pair');
  await a.tap('home-一起玩');
  await b.reload();
  assert.match(a.text, /八子流转/);
  checkToasts(a, b);
});

test('五种异地邀约都能由另一半发起，断线收卡或冷启动后仍需本人赴约，再次点卡回到原局', async (t) => {
  for (const [kind, title] of [
    ['bridge', '连心桥'],
    ['join', '一横一竖'],
    ['sync', '不约而同'],
    ['offer', '你出我选'],
    ['tide', '八子流转'],
  ]) {
    await t.test(title, async (t) => {
      const [recipient, sender] = await pair(t);
      recipient.events.Hide();
      await frame();
      await sender.reload();
      await select(sender, kind);
      const count = {};
      for (const phone of [sender, recipient])
        phone.network.send = async ({ action }, next) => {
          const reply = await next();
          if (!['duetInvite', 'duetAccept'].includes(action)) return reply;
          count[action] = (count[action] || 0) + 1;
          if (action === 'duetInvite') return { result: null };
          throw new Error('network timeout');
        };
      await sender.tap('begin-play');
      const card = sender.cards[0];
      assert.ok(card);
      assert.ok(card.title.includes(title));
      assert.match(card.query, /^offer=offer-[a-f0-9]{24}$/);
      let offline = true;
      const invoke = recipient.network.send;
      recipient.network.send = async (data, next) => {
        if (offline && data.action === 'sync') return undefined;
        return invoke(data, next);
      };
      await recipient.restart(card);
      assert.doesNotMatch(recipient.messages.join(''), /已经结束|过期|已失效/);
      assert.equal(count.duetAccept, undefined);
      offline = false;
      await recipient.reload();
      assert.ok(recipient.text.includes(title));
      assert.equal(count.duetAccept, undefined);
      await recipient.tap('home-一起玩');
      await sender.reload();
      for (const p of [sender, recipient]) assert.ok(p.buttons.some((b) => b.id === 'duet-back'));
      await recipient.tap('duet-back');
      await recipient.open(card);
      assert.ok(recipient.buttons.some((b) => b.id === 'duet-back'));
      assert.deepEqual(count, { duetInvite: 1, duetAccept: 1 });
      checkToasts(recipient, sender);
    });
  }
});

test('异地信箱写入后两人都丢回执，只有一封来信，拆信前不剧透', async (t) => {
  const [a, b] = await pair(t);
  const calls = [];
  for (const p of [a, b])
    p.network.send = async ({ action }, next) => {
      const answer = await next();
      if (action === 'letterStart' || action === 'letterSend') {
        calls.push(action);
        return { result: { code: 'ROOM_UNCONFIRMED', error: '暂未收到棋室确认，请刷新查看' } };
      }
      return answer;
    };
  for (const id of ['open-plays', 'mailbox', 'letter-draw', 'post-start']) await a.tap(id);
  for (const point of ['B3', 'C3', 'D4', 'E5', 'F4', 'G3', 'H3']) await a.stone(point);
  const write = async (p, words) => {
    await p.tap('letter-main');
    await p.answer(true, words);
    await p.tap('letter-main');
  };
  await write(a, '初见那天');
  await b.reload();
  await b.tap('home-mail');
  assert.doesNotMatch(b.text, /初见那天/);
  await write(b, '是在车站吗');
  await a.reload();
  assert.match(a.text, /在车站吗/);
  await a.tap('letter-yes');
  await a.tap('letter-main');
  await b.reload();
  assert.doesNotMatch(b.text, /初见那天/);
  await write(b, '见面的那天');
  await a.reload();
  for (const p of [a, b]) {
    assert.match(p.text, /初见那天/);
    assert.doesNotMatch(p.messages.join(''), /核对|未收到|重试/);
  }
  assert.deepEqual(calls, ['letterStart', 'letterSend', 'letterSend', 'letterSend']);
  checkToasts(a, b);
});
