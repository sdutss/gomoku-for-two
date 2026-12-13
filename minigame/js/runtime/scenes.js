const { colors: C } = require('../render');
const { frame } = require('../engine');
const Board = require('./board');
const modes = [
  { title: '经典棋', sec: 30, target: 1, detail: '慢慢想，好好下' },
  { title: '闪电棋', sec: 10, target: 1, detail: '跟上彼此的节奏' },
  { title: '双胜赛', sec: 45, target: 2, detail: '先赢两局' }
];

function heart(r, x, y, size, color) {
  const ctx = r.ctx;
  ctx.save();ctx.translate(x, y);ctx.scale(size / 20, size / 20);
  ctx.beginPath();ctx.moveTo(0, 5);ctx.bezierCurveTo(-15, -4, -8, -14, 0, -7);
  ctx.bezierCurveTo(8, -14, 15, -4, 0, 5);ctx.fillStyle = color;ctx.fill();ctx.restore();
}

function tabs(app, r) {
  const ctx = r.ctx;
  ctx.save();ctx.shadowColor = 'rgba(28,60,47,.05)';ctx.shadowBlur = 20;ctx.shadowOffsetY = 5;
  r.box(20, 646, 335, 50, '#ffffff', null, 25);ctx.restore();
  ['棋室', '棋谱', '我们'].forEach((label, i) => {
    const x = 20 + i * 112;
    if (app.tab === i) r.box(x + 9, 653, 94, 36, '#edf1e8', null, 18);
    r.text(label, x + 56, 671, 14, app.tab === i ? C.green : C.muted, 'center');
    r.buttons.push({ x, y: 646, w: 112, h: 50, action: () => app.navigate(i) });
  });
}

function header(app, r, title) {
  r.text(title, 22, 32, 30, C.ink, 'left', true);
  r.photo('bear', 290, 13, 34, 34, 17);
  r.photo('rabbit', 318, 13, 34, 34, 17);
  r.buttons.push({ x: 280, y: 5, w: 75, h: 52, action: () => app.navigate(2) });
}

function connection(app, r) {
  r.box(20, 76, 335, 42, '#e9ece4', null, 21);
  ['异地连线', '同屏对弈'].forEach((label, i) => {
    const selected = app.bus.remote === !i, x = 24 + i * 165;
    if (selected) r.box(x, 80, 161, 34, '#ffffff', null, 17);
    r.text(label, x + 80, 97, 13, selected ? C.green : C.muted, 'center');
    r.buttons.push({ x, y: 76, w: 165, h: 42, action: () => app.switchMode(!i) });
  });
}

function playerName(app, seat) {
  const state = app.bus.state;
  const person = state && state.people && state.people[seat];
  return person && person.name || (seat === (app.bus.remote ? app.bus.player : 0) ? '我' : '另一半');
}

function home(app, r) {
  header(app, r, '五子有你');
  connection(app, r);
  const ctx = r.ctx, s = app.bus.state;
  const gradient = ctx.createLinearGradient(20, 143, 355, 405);
  gradient.addColorStop(0, '#295545');gradient.addColorStop(1, '#183b32');
  r.box(20, 140, 335, 265, gradient, null, 23);
  ctx.save();ctx.clip();
  r.text(app.bus.remote ? '隔着距离，' : '坐在一起，', 43, 182, 28, '#f7f3e5', 'left', true);
  r.text('也想和你下一盘。', 43, 224, 28, '#f7f3e5', 'left', true);
  r.text(playerName(app, 0), 69, 376, 14, '#f8f4e8', 'center');
  r.text(playerName(app, 1), 136, 376, 14, '#f8f4e8', 'center');
  r.photo('bear', 43, 300, 53, 53, 27);
  r.photo('rabbit', 110, 300, 53, 53, 27);
  heart(r, 104, 285, 11, '#d5a18e');
  ctx.save();ctx.translate(203, 264);ctx.rotate(-.16);
  Board.surface(r, 0, 0, 195);
  const sample = [[5,7,1], [6,7,2], [7,7,1], [7,8,2], [8,7,1], [8,8,2], [9,7,1]];
  sample.forEach(([col,row,color]) => {
    const scale = 195 / Board.TOTAL;
    r.stone((Board.PAD + col * Board.CELL) * scale, (Board.PAD + row * Board.CELL) * scale, color, Board.CELL * .43 * scale);
  });
  ctx.restore();ctx.restore();
  let label = app.bus.remote ? app.bus.bound ? '和' + (playerName(app, 1 - app.bus.player)) + '下一局  ↗' : '邀请另一半，一起下棋  ↗' : '两个人，下一盘  ↗';
  if (app.bus.meta.locked) label = '加入另一半的棋室  ↗';
  if (app.bus.meta.waiting) label = '等待另一半确认';
  if (s && s.phase === 'play') label = '继续这盘棋  ↗';
  if (s && ['offer','next'].includes(s.phase)) label = s.series.by === app.bus.player ? '等待对方接受' : '接受邀约，开始下棋  ↗';
  if (s && s.phase === 'over' && !s.series.done) label = '继续下一局  ↗';
  r.button(label, 20, 426, 335, 54, () => app.start(), true, app.ready && !app.busy);
  const status = app.error ? '连接中断，轻点重试' : !app.ready ? '正在连接你们的棋室…' :
    app.bus.meta.waiting ? '加入申请已发出' : app.bus.remote ? app.bus.bound ? '你们已经在同一间棋室' : '首次连接后，棋室只属于你们两人' : '轮流执棋，共用一部手机';
  r.text(status, 187, 500, 11, app.error ? C.red : C.muted, 'center');
  if (app.error) r.buttons.push({ x: 20, y: 482, w: 335, h: 30, action: () => app.send('sync') });
  r.text('每手用时', 22, 533, 12, C.muted);
  const selectable = !s || s.phase === 'idle' || s.phase === 'over' && s.series.done;
  modes.forEach((m, i) => {
    const x = 20 + i * 114, selected = app.mode === i;
    r.box(x, 554, 107, 67, selected ? '#e7ede1' : '#fffefa', selected ? '#9aaf98' : C.line, 13);
    r.text(m.title, x + 14, 575, 13, selected ? C.green : C.muted);
    r.text(m.sec, x + 14, 601, 22, C.ink);
    r.text('秒', x + 49, 604, 10, C.muted);
    if (selectable) r.buttons.push({ x, y: 550, w: 107, h: 74, action: () => { app.mode = i; app.saveOptions(); } });
  });
  tabs(app, r);
}

function player(app, r, index, y, replay) {
  const s = app.bus.state, g = replay ? app.record : s.g;
  const active = !replay && s.phase === 'play' && g.turn === index;
  const name = playerName(app, index);
  r.box(12, y, 351, 75, active ? '#e7ede2' : '#ffffff', active ? '#c0ceba' : null, 17);
  r.photo(index ? 'rabbit' : 'bear', 24, y + 12, 51, 51, 26);
  r.text(name, 88, y + 24, 19, index ? C.red : C.green, 'left', true);
  r.stone(94, y + 51, g.black === index ? 1 : 2, 5);
  r.text((g.black === index ? '执黑' : '执白') + (active ? ' · 正在思考' : ''), 107, y + 51, 11, C.muted);
  if (replay) return;
  const sec = active ? app.bus.remaining() : s.series.sec;
  const danger = active && sec <= 5;
  r.text(String(sec).padStart(2, '0'), 318, y + 34, 33, danger ? C.red : active ? C.green : '#b6bcb1', 'right');
  r.text('秒', 327, y + 42, 10, C.muted);
  if (active) {
    const ctx = r.ctx;
    const end = Math.max(.001, sec / s.series.sec) * Math.PI * 2;
    ctx.beginPath();ctx.arc(299, y + 34, 30, -Math.PI / 2, -Math.PI / 2 + end);
    ctx.strokeStyle = danger ? '#c58270' : '#c2cfb8';ctx.lineWidth = 2;ctx.stroke();
  }
}

function board(app, r) {
  const s = app.bus.state, replay = app.scene === 'replay';
  const g = replay ? app.record : s.g;
  r.text('‹', 24, 23, 32, C.ink);
  r.buttons.push({ x: 10, y: 0, w: 54, h: 46, action: () => { app.scene = 'home'; app.dirty = true; } });
  const mode = !replay && modes.find(m => m.sec === s.series.sec && m.target === s.series.target);
  r.text(replay ? '一起下过的棋' : mode ? mode.title : '双人棋局', 187, 16, 19, C.ink, 'center', true);
  r.text(replay ? '棋谱回看' : (app.bus.remote ? '异地连线' : '同屏对弈') + ' · ' + s.series.score.join(' — '), 187, 39, 10, C.muted, 'center');
  if (!replay) {
    r.text('···', 339, 22, 25, C.ink, 'center');
    r.buttons.push({ x: 314, y: 0, w: 49, h: 47, action: () => app.openSheet('menu') });
  }
  player(app, r, 1, 60, replay);
  const x = 12, y = 151;
  Board.surface(r, x, y, Board.TOTAL, app.theme);
  app.boardRect = { x: x + Board.PAD, y: y + Board.PAD, step: Board.CELL };
  Board.stones(app, r, replay ? frame(g.events, app.step) : g.b, x, y, replay);
  player(app, r, 0, 518, replay);
  if (replay) {
    r.text(`${app.step} / ${g.events.length} 步`, 187, 618, 12, C.muted, 'center');
    r.button('上一步', 12, 647, 108, 43, () => { app.step = Math.max(0, app.step - 1); app.dirty = true; });
    r.button('下一步', 133, 647, 108, 43, () => { app.step = Math.min(g.events.length, app.step + 1); app.dirty = true; }, true);
    r.button('到最后', 254, 647, 109, 43, () => { app.step = g.events.length; app.dirty = true; });
    return;
  }
  const name = playerName(app, g.turn);
  const message = s.phase === 'over' ? (g.w < 0 ? '这一局，平分秋色' : (playerName(app, g.w)) + '赢了 · ' + g.why) :
    app.error ? '连接中断，正在重连…' : app.busy ? '正在同步…' : g.request ? '有一条' + g.request.type + '请求待处理' :
      app.sel >= 0 ? '再次轻点同一位置，落子' : !app.bus.remote || g.turn === app.bus.player ? '轮到' + name + '，轻点棋盘选位置' : '等' + name + '落子';
  r.text(message, 187, 619, 12, s.phase === 'over' ? C.red : C.muted, 'center');
  if (s.phase === 'over') r.button(s.series.done ? '再来一局  ↗' : '继续下一局  ↗', 70, 646, 235, 46, () => app.start(), true, !app.busy);
  else {
    r.button(g.request ? '处理请求' : '悔棋', 12, 646, 100, 46, () => g.request ? app.openSheet('request') : app.confirmUndo(), false, !app.busy && (g.request || g.stack.length > 0));
    r.button('棋局菜单', 123, 646, 177, 46, () => app.openSheet('menu'), true);
    r.button(app.sound ? '音效开' : '音效关', 310, 646, 53, 46, () => app.toggleSound());
  }
}

function records(app, r) {
  header(app, r, '一起下过的棋');
  r.text('每一局，都留在这里。', 22, 77, 12, C.muted);
  if (!app.records.length) {
    Board.surface(r, 112, 180, 151);
    r.stone(169, 256, 1, 16);r.stone(204, 256, 2, 16);
    r.text(app.recordsLoading ? '正在翻开棋谱…' : '下完第一盘，再来回看吧。', 187, 373, 14, C.muted, 'center');
  }
  app.records.forEach((g, i) => {
    const y = 108 + i * 78;
    r.box(20, y, 335, 66, '#ffffff', null, 15);
    r.stone(43, y + 32, g.w < 0 ? 2 : g.w === g.black ? 1 : 2, 10);
    r.text(g.w < 0 ? '平局' : (playerName(app, g.w)) + '获胜', 66, y + 22, 17, C.ink, 'left', true);
    r.text((g.day || '') + ' · ' + g.why, 66, y + 46, 10, C.muted);
    r.text('回看 ›', 336, y + 33, 12, C.green, 'right');
    r.buttons.push({ x: 20, y, w: 335, h: 66, action: () => { app.record = g; app.step = g.events.length; app.scene = 'replay'; app.dirty = true; } });
  });
  if (app.recordsError) r.button('重试读取', 112, 575, 151, 41, () => app.loadRecords());
  tabs(app, r);
}

function us(app, r) {
  header(app, r, '只有我们');
  r.box(20, 93, 335, 240, '#e7ede1', null, 22);
  r.photo('bear', 66, 128, 83, 83, 42);
  r.photo('rabbit', 226, 128, 83, 83, 42);
  heart(r, 187, 175, 21, '#bb8974');
  r.text(playerName(app, 0), 108, 242, 25, C.green, 'center', true);
  r.text(playerName(app, 1), 267, 242, 25, C.red, 'center', true);
  const status = app.bus.remote ? app.bus.bound ? '已连接 · 同一间棋室' : '等待连接彼此的棋室' : '同屏对弈 · 在你身边';
  r.text(status, 187, 294, 12, C.muted, 'center');
  r.button(app.bus.meta.locked || app.bus.meta.waiting ? '填写邀请码' : app.bus.bound ? '查看双人绑定' : '邀请另一半', 20, 356, 335, 49, () => app.pair(), true, !app.busy);
  [['落子音效', app.sound, () => app.toggleSound()], ['轻触振动', app.vibe, () => app.toggleVibe()], ['棋盘主题', app.theme === 'sage', () => app.toggleTheme()]].forEach(([label,on,fn],i) => {
    const y = 429 + i * 59;
    r.box(20, y, 335, 49, '#ffffff', null, 14);
    r.text(label, 37, y + 25, 14, C.ink);
    const value = i === 2 ? on ? '青石' : '原木' : on ? '开启' : '关闭';
    r.text(value + '  ›', 337, y + 25, 12, on ? C.green : C.muted, 'right');
    r.buttons.push({ x: 20, y, w: 335, h: 49, action: fn });
  });
  tabs(app, r);
}

function sheet(app, r) {
  const ctx = r.ctx;
  const progress = Math.min(1, (Date.now() - app.sheetAt) / 240);
  const y = 700 - app.sheetHeight + Math.pow(1 - progress, 3) * 100;
  r.box(6, y, 363, app.sheetHeight + 20, '#f7f8f2', null, 25);
  r.box(167, y + 10, 41, 4, '#d5dcd0', null, 2);
  r.text({ menu:'这盘棋', pair:'连接彼此', request:'听听对方的请求' }[app.sheet], 28, y + 46, 25, C.ink, 'left', true);
  r.text('×', 338, y + 44, 26, C.muted, 'center');
  r.buttons.push({ x: 310, y: y + 20, w: 48, h: 46, action: () => app.closeSheet() });
  if (app.sheet === 'menu') {
    const rows = [
      ['握手言和', '双方同意后结束本局', () => app.request('求和')],
      ['棋盘主题', app.theme === 'sage' ? '青石 · 轻点切换原木' : '原木 · 轻点切换青石', () => app.toggleTheme()],
      ['认输', '本局棋谱会保存', () => app.resign()],
      ['返回棋室', '棋局计时继续', () => { app.closeSheet();app.scene='home';app.dirty=true; }]
    ];
    rows.forEach(([title,sub,action],i) => {
      const top = y + 86 + i * 58;
      r.text(title, 30, top + 10, 15, i === 2 ? C.red : C.ink);
      r.text(sub, 30, top + 32, 10, C.muted);
      r.text('›', 340, top + 20, 20, C.muted, 'center');
      r.buttons.push({x:22,y:top-8,w:333,h:54,action});
      if (i < 3) {ctx.beginPath();ctx.moveTo(30,top+45);ctx.lineTo(345,top+45);ctx.strokeStyle=C.line;ctx.lineWidth=.6;ctx.stroke();}
    });
  } else if (app.sheet === 'pair') {
    const m = app.bus.meta;
    if (app.bus.bound) {
      r.photo('bear', 95, y + 91, 64, 64, 32);r.photo('rabbit', 215, y + 91, 64, 64, 32);
      heart(r, 187, y + 125, 19, C.red);
      r.text('你们已在同一间棋室。', 187, y + 196, 15, C.green, 'center');
    } else if (m.apply) {
      r.text(m.apply.name + '申请加入你的棋室', 28, y + 100, 16, C.ink);
      r.text('确认码 ' + m.apply.pin, 28, y + 136, 12, C.muted);
      r.button('确认是 TA',28,y+180,319,47,()=>app.approve(true),true,!app.busy);
      r.button('拒绝申请',28,y+242,319,43,()=>app.approve(false),false,!app.busy);
    } else {
      r.text('把邀请发给另一半，等对方申请加入。',28,y+100,14,C.muted);
      const sameCode = app.copyCode === m.code;
      const copied = sameCode && app.copyStatus === 'success';
      const copyLabel = app.copying ? '复制中…' : copied ? '已复制邀请码' : '复制邀请码';
      r.box(28,y+124,319,38,'#e8ede2',null,9);
      r.text(m.code ? m.code.slice(0,10) + '…' + m.code.slice(-8) : '邀请码已过期，请重新生成邀请',40,y+143,11,C.green);
      r.text('查看 ›',335,y+143,11,C.muted,'right');
      r.buttons.push({x:28,y:y+124,w:319,h:38,action:()=>app.showInviteCode()});
      r.button('微信邀请另一半  ↗',28,y+178,319,49,()=>app.share(),true,!!m.code);
      r.button(copyLabel,28,y+241,319,43,()=>app.copyInvite(),false,!!m.code&&!app.copying);
      r.button('重新生成邀请',28,y+298,319,41,()=>app.send('invite'),false,!app.busy);
    }
  } else {
    const request=app.bus.state.g.request;
    if (!request) {r.text('请求已处理',28,y+100,15);return;}
    const mine=app.bus.remote&&request.p===app.bus.player;
    r.text((playerName(app, request.p))+'想'+(request.type==='悔棋'?'悔一步棋':'和你握手言和'),28,y+100,17,C.ink);
    r.text('请求期间，棋钟继续计时。',28,y+134,11,C.muted);
    if (mine) r.button('撤回请求',28,y+179,319,47,()=>app.answer('withdraw'));
    else {
      r.button('好呀',28,y+179,153,47,()=>app.answer('answer',true),true,!app.busy);
      r.button('这次继续下',194,y+179,153,47,()=>app.answer('answer',false),false,!app.busy);
    }
  }
}
module.exports={ home, board, records, us, sheet, modes };
