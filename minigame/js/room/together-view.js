'use strict';
const P = require('./together-rules');
const C = require('./palette');
const { description, titles, examples } = require('./together');
const center = { align: 'center' };
const gold = C.ochre;
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

function heart(v, x, y, r) {
  const ctx = v.ctx;
  const fill = ctx.createRadialGradient(x - r * 0.26, y - r * 0.36, r * 0.08, x, y, r);
  fill.addColorStop(0, '#fad47e');
  fill.addColorStop(0.68, '#d99536');
  fill.addColorStop(1, '#af7223');
  v.circle(x, y, r, fill, gold);
  v.icon('heart', x, y, C.ivory, r * 0.082);
  ctx.fillStyle = C.ivory;
  ctx.fill();
}
function stones(v, x, y, step, c, size) {
  const dot = c.cells || [];
  const xy = (i) => [x + P.col(i) * step, y + P.row(i) * step];
  if (size >= 165) {
    for (let n = 0; n < 9; n++) {
      const opts = { ...center, color: '#395b4b', weight: 550 };
      const font = clamp(step * 0.31, 10, 13);
      v.text('ABCDEFGHI'[n], x + n * step, y - step * 0.62, font, opts);
      v.text(n + 1, x - step * 0.62, y + n * step, font, opts);
    }
  }
  if (c.band >= 0) {
    v.rect(
      x - step * 0.44,
      y + (c.band - 0.44) * step,
      step * 8.88,
      step * 0.88,
      'rgba(48,127,86,.17)',
      step * 0.44,
      C.jade
    );
    for (let i = 0; i < 9; i++)
      if (!dot[c.band * 9 + i]) v.circle(x + step * i, y + c.band * step, step * 0.09, C.jade);
  }
  const selected = c.selected || [];
  dot.forEach((color, i) => {
    if (!color) return;
    const [px, py] = xy(i),
      r = step * 0.427;
    if (color === 3 || color === 4) heart(v, px, py, r);
    else v.stone(px, py, r, color, c.gone === i && selected.length ? 0.25 : 1);
    if (c.last && c.last.includes(i) && color < 3) v.circle(px, py, r * 0.2, color === 1 ? '#fbd482' : gold);
    if (c.gone === i) {
      const ctx = v.ctx;
      ctx.save();
      if (ctx.setLineDash) ctx.setLineDash([4, 3]);
      v.circle(px, py, step * 0.49, null, gold, 2.1);
      ctx.restore();
    }
  });
  if (c.pair)
    c.pair.forEach((i, k) => {
      const [px, py] = xy(i);
      v.circle(px, py, step * 0.43, '#fff3cb', gold, 2);
      v.text(k + 1, px, py, step * 0.45, { ...center, color: gold, weight: 650 });
    });
  selected.forEach((i) => {
    const [px, py] = xy(i);
    if (c.previewColor) v.stone(px, py, step * 0.36, c.previewColor, 0.68);
    else v.circle(px, py, step * 0.33, 'rgba(30,90,65,.24)');
    v.circle(px, py, step * 0.46, null, C.jade, 2.3);
    v.circle(px, py, step * 0.105, C.jade, C.ivory);
  });
  if (c.lines)
    c.lines.forEach((line, k) => {
      if (!line.length) return;
      v.line(...xy(line[0]), ...xy(line[line.length - 1]), k ? '#af6d1a' : '#ffd27a', Math.max(2, step * 0.086));
      for (const i of line) if (dot[i] > 2) heart(v, ...xy(i), step * 0.427);
    });
}

function emblem(v, kind, cx, cy, scale = 1) {
  const r = 12 * scale;
  for (const off of [-r, 0, r]) {
    v.line(cx - r * 1.36, cy + off, cx + r * 1.36, cy + off, '#94a895', 0.75);
    v.line(cx + off, cy - r * 1.36, cx + off, cy + r * 1.36, '#94a895', 0.75);
  }
  const piece = (a, b, color = 1) => v.stone(cx + r * a, cy + r * b, r * 0.42, color);
  if (kind === 'bridge') {
    piece(-1, -1);
    piece(1, 1);
    piece(1, -1, 2);
    piece(-1, 1, 2);
    heart(v, cx, cy, r * 0.56);
  } else if (kind === 'join') {
    v.line(cx - 1.35 * r, cy, cx + 1.35 * r, cy, '#8eb695', r * 0.48);
    v.line(cx, cy - r * 1.35, cx, cy + r * 1.35, '#8eb695', r * 0.48);
    piece(0, 0);
  } else if (kind === 'sync') {
    piece(-1, 0);
    piece(1, 0);
    piece(0, -1, 2);
    piece(0, 1, 2);
    heart(v, cx, cy, r * 0.56);
  } else if (kind === 'offer') {
    piece(-1, 0);
    piece(0, 0);
    for (const z of [-1, 1]) {
      v.line(cx, cy, cx + r, cy + r * z, gold, 1.25);
      v.circle(cx + r, cy + r * z, r * 0.43, C.ivory, gold, 1.2);
    }
  } else {
    piece(-1, 0);
    piece(0, 0);
    piece(1, 0);
    v.circle(cx - r, cy, r * 0.63, null, gold, 1.4);
    v.icon('next', cx, cy + r, C.jade, 0.7);
  }
}

function wrapText(v, string, width, size, weight = 400) {
  const lines = [];
  let current = '';
  v.ctx.font = weight + ' ' + size + 'px "PingFang SC","Microsoft YaHei",sans-serif';
  const fits = (s) => v.ctx.measureText(s).width <= width;
  // Keep short coordinates, Latin words and punctuation together when possible.
  const units = [];
  for (const ch of Array.from(string)) {
    const previous = units[units.length - 1];
    if (
      previous &&
      (/[。，！？、：；）》」”’…]/.test(ch) ||
        /[《（「“]$/.test(previous) ||
        (/[a-zA-Z0-9]$/.test(previous) && /[a-zA-Z0-9]/.test(ch))) &&
      fits(previous + ch)
    )
      units[units.length - 1] += ch;
    else units.push(ch);
  }
  for (const unit of units) {
    if (current && !fits(current + unit)) {
      lines.push(current.trim());
      current = '';
    }
    if (current || unit.trim()) current += unit;
  }
  if (current) lines.push(current.trim());
  return lines;
}
function paragraph(v, string, x, y, width, size, lineHeight, limit = 3, opts = {}) {
  const lines = wrapText(v, string, width, size, opts.weight);
  lines.slice(0, limit).forEach((line, n) => {
    const text = n === limit - 1 && lines.length > limit ? line + '…' : line;
    v.text(text, x, y + n * lineHeight, size, { color: C.mute, width, ...opts });
  });
}
function scopePicker(v, p, x, y, w) {
  const labels = [
    ['remote', '异地一起'],
    ['local', '同屏双人'],
    ['solo', '自己练习'],
  ];
  v.segments('scope-', labels, p.scope, x, y, w, key => p.selectScope(key));
}

function plays(v, p) {
  const app = p.app,
    x = 20,
    w = v.w - 40,
    y = v.top;
  v.pageTitle('一起玩', null, 155);
  v.button(
    'mailbox',
    '信箱',
    v.w - 166,
    y - 4,
    74,
    44,
    () => app.letters.box(p.scope === 'local' || (p.scope === 'solo' && app.room.access !== 'bound')),
    'quiet'
  );
  if (app.letters.homeMail) v.circle(v.w - 103, y + 4, 4.5, '#a25932');
  v.button('play-diary', '回忆', v.w - 87, y - 4, 78, 44, () => p.memories('plays'), 'flat', 'book');
  scopePicker(v, p, x, y + 51, w);
  const top = y + 108,
    bottom = v.bottom - 56;
  const incoming = app.room.offer && app.room.offer.by !== app.room.seat;
  const otherTable = app.room.game || app.room.offer || app.room.nextRound && app.room.nextRound.ready.some(Boolean);
  const showBar = p.remote && (p.table || otherTable || p.remoteNotice || app.room.access !== 'bound');
  const h = clamp((bottom - top - (showBar ? 58 : 0)) / 5, 72, 97);
  const begin = top + (showBar ? 58 : 0);
  v.scroll('plays', top, bottom, begin + 5 * h + 85, () => {
    if (showBar) {
      const title = p.table
        ? '继续' + description(p.table.kind, p.table.level)
        : incoming
          ? '另一半约你了 · 去看看'
          : otherTable ? app.room.offer ? '已留座，回棋室查看邀约' : '回棋室继续对局' : p.remoteNotice ||
            (app.room.access === 'waiting' ? '等 TA 确认配对 · 查看' : '先配对，也可以选好再邀请');
      v.button(
        'play-pair',
        title,
        x,
        top,
        w,
        48,
        () =>
          p.table
            ? p.resume()
            : otherTable
              ? app.go('home')
              : p.remoteNotice
                ? app.refresh()
                : app.openPair('plays'),
        'quiet',
        'next'
      );
    }
    P.modes.forEach((m, index) => {
      const sy = begin + h * index,
        id = 'play-' + m.id,
        cy = sy + h / 2;
      const little = v.w <= 350;
      const left = x + (little ? 52 : 61);
      const active = !p.remote && p.slot(m.id, m.id === 'bridge' ? p.focusLevel : 0);
      const resume = active && !active.ended;
      if (app.pressed === id || resume)
        v.rect(x - 4, sy + 2, w + 8, h - 4, app.pressed === id ? C.active : C.tint, C.radius.panel);
      emblem(v, m.id, x + (little ? 22 : 26), cy, little ? 1 : 1.14);
      v.text(m.name, left, cy - 12, 20, { title: true, weight: 660 });
      const tag =
        m.id === 'bridge'
          ? resume
            ? '接着第 ' + (active.level + 1) + ' 关'
            : P.bridges.filter((d, k) => p.hasSolved(k)).length + ' / 5 关'
          : resume
            ? '接着下'
            : m.label;
      v.text(tag, x + w - 19, cy - 12, 12, { align: 'right', color: resume ? gold : C.mute });
      const note = p.scope === 'solo' && m.id === 'bridge' ? '自己补齐黑白两条线' : m.goal;
      v.text(note, left, cy + 15, little ? 12 : 13, { color: C.mute, width: x + w - left - 12 });
      v.icon('next', x + w - 3, cy - 12, C.jade, 0.85);
      if (index < P.modes.length-1) v.line(left, sy + h - 1, x + w, sy + h - 1, '#c7d4c5');
      v.hit(id, x, sy, w, h, () => p.detail(m.id));
    });
    const sy = begin + 5 * h + 9;
    v.rect(x, sy, w, 62, app.pressed === 'play-post' ? C.active : C.tint, C.radius.panel);
    v.icon('book', x + 23, sy + 31, C.jade);
    v.text('给 TA 留一封信', x + 45, sy + 20, 16, { weight: 620 });
    v.text('不用同时在线，随时可以回信', x + 45, sy + 43, 12, { color: C.mute, width: w - 64 });
    v.icon('next', x + w - 16, sy + 31);
    v.hit('play-post', x, sy, w, 62, () =>
      app.letters.box(p.scope === 'local' || (p.scope === 'solo' && app.room.access !== 'bound'))
    );
  });
  v.tabs('plays');
}

const shortRules = {
  bridge: ['你们各执一色，轮流补齐缺口。', '让两条方向不同的五连共用一颗金心。'],
  join: ['一人选横线，一人在这条线上定落点。', '每轮互换分工，抢在白鹭前连五。'],
  sync: ['各自藏一手，同点落一颗共用的同心子。', '同一轮都连五，算两个人一起赢。'],
  offer: ['你给自己的棋提两个位置，TA 挑一个。', '一轮双选，一轮自由，谁先连五谁赢。'],
  tide: ['第九颗落下时，先移走最早的那颗。', '移走后再判连五，42 手未分胜负算和棋。'],
};
const soloNotes = {
  bridge: '两种颜色都由你来下。',
  join: '小兔是你的搭档，白鹭是对手。',
  sync: '小兔先锁定，再等你选，不会偷看。',
  offer: '小兔会出题，也会挑你出的题。',
  tide: '你执黑，留意下一颗要离开的棋。',
};
const tips = {
  join: '试试「只说一个字」。选行时只说攻或守，看看 TA 会落在哪里。',
  sync: '「一起点灯」两次选中同一点，点亮两盏灯，再试试同一轮连五。',
  offer: '试着造出两处缺口，让 TA 怎么挑都帮你连五。',
  tide: '看一眼金圈。TA 的四连也可能自己断开。',
};
function playDetail(v, p) {
  const { app, kind, scope } = p,
    x = 20,
    w = v.w - x * 2,
    y = v.top;
  v.pageTitle(p.info.name, () => app.go('plays'), 102);
  v.button('about-play', '规则', v.w - 102, y - 4, 86, 44, () => p.showRules(), 'flat', 'book');
  scopePicker(v, p, x, y + 52, w);
  const bridge = kind === 'bridge';
  const top = y + 105,
    bottom = v.bottom - (p.remoteNotice ? 85 : 65);
  const footer = bridge ? 109 : 122;
  // Keep the last line above the connection notice on shorter screens.
  const h = clamp(Math.min((bottom - top) * 0.37, bottom - top - 95 - footer), 84, 179);
  const cy = top + 6 + h / 2;
  const lines = shortRules[kind];
  const explain = top + h + 32;
  const middle = explain + 63;
  const tiny = v.w < 360;
  const note = bridge ? (p.level < 2 ? '各补一颗，找一找空缺。' : '各补两颗，每条线只穿过一个金心。') : tips[kind];
  v.scroll('playDetail', top, bottom, middle + footer, () => {
    v.rect(x, top + 6, w, h, C.base, C.radius.panel);
    const ox = x + w * 0.22,
      left = x + w * 0.43;
    if (bridge) {
      const state = P.bridge(p.level);
      const width = Math.min(w * 0.37, h - 18);
      v.board(ox - width / 2, cy - width / 2, width, { count: 9, cells: state.board });
    } else emblem(v, kind, ox, cy, Math.min(w * 0.0069, h / 47));
    v.text(bridge ? P.bridges[p.level].name : p.info.label, left, cy - 24, tiny ? 19 : 22, {
      title: true,
      weight: 620,
      width: x + w - left - 5,
    });
    const desc =
      scope === 'solo'
        ? soloNotes[kind]
        : bridge
          ? p.hasSolved(p.level) ? '这关已搭好，可以再试。' : '黑白各补 ' + (p.level < 2 ? '一' : '两') + ' 颗。'
          : scope === 'remote'
            ? app.room.access === 'bound' ? app.isPartnerHere() ? 'TA 在棋室，可以约一局。' : '邀约保留 30 分钟。' : '配对后由 TA 赴约。'
            : '把手机留在两人中间。';
    paragraph(v, desc, left, cy + 6, x + w - left - 11, 13, 20, 2);
    lines.forEach((line, i) => v.text(line, x + 1, explain + 25 * i, tiny ? 13 : 14, { width: w, color: C.ink }));
    if (bridge) {
      v.text('挑一关', x, middle, 16, { weight: 620 });
      v.text(note, x + w, middle, 12, { align: 'right', width: w - 66, color: C.mute });
      const width = (w - 24) / 5;
      P.bridges.forEach((d, k) => {
        const bx = x + k * (width + 6),
          sel = k === p.level,
          won = p.hasSolved(k);
        v.rect(bx, middle + 21, width, 49, sel ? C.jade : app.pressed === 'bridge-' + k ? C.tint : C.surface, C.radius.control, sel ? C.jade : C.line);
        v.text(k + 1, bx + width / 2, middle + 45, 18, { ...center, color: sel ? C.ivory : C.ink, weight: 580 });
        if (won) v.icon('check', bx + width - 10, middle + 30, sel ? C.ivory : gold, 0.7);
        v.hit('bridge-' + k, bx, middle + 19, width, 53, () => {
          p.level = k;
          app.redraw();
        });
      });
      const resume = !p.remote && p.slot();
      const line = resume && !resume.ended ? '已下 ' + resume.position.n + ' 手，可以接着搭' :
        P.bridges.filter((_, i) => p.hasSolved(i)).length + ' / 5 关已搭好';
      v.text(line, x, middle + 94, 13, { color: C.deepJade });
    } else {
      v.text('试试关键一手', x, middle, 16, { weight: 630 });
      v.text('同屏示例 · 不计战绩', x + w, middle, 12, { align: 'right', color: C.mute });
      examples[kind].forEach(([label], k) =>
        v.button(
          'example-' + k,
          label,
          x + (k * (w + 8)) / 2,
          middle + 18,
          (w - 8) / 2,
          45,
          () => p.startExample(k),
          'quiet',
          'next'
        )
      );
      paragraph(v, note, x, middle + 88, w, 13, 20, 2);
    }
  });
  if (p.remoteNotice)
    v.text(p.remoteNotice, v.w / 2, v.bottom - 71, 13, { ...center, color: C.deepJade, width: w });
  v.button(
    'begin-play',
    app.busy && p.remote ? Date.now() - app.sentAt >= C.motion.slow ? '正在核对邀约…' : '正在发起邀约…' : p.primaryLabel(),
    x,
    v.bottom - 53,
    w,
    50,
    p.remote && app.busy ? null : () => p.start(),
    'primary'
  );
}
function turn(p, g) {
  const s = g.position,
    app = p.app,
    names = p.names(g);
  if (s.result) return P.outcome(g, names);
  if (s.stage === 'reveal') return s.last.same ? '想到一起了' : '一起亮棋';
  if (s.stage === 'pass') return '换 TA 暗选';
  if (p.remote && s.mode === 'sync') return g.locked[app.room.seat] ? '已锁定' : '请你暗选';
  const seat = P.actor(g),
    me = p.remote ? seat === app.room.seat : g.scope === 'solo';
  const word =
    s.stage === 'row'
      ? '选行'
      : s.stage === 'col'
        ? '选列'
        : s.stage === 'offer' && P.needsPair(s)
          ? '出两个点'
          : s.stage === 'choose'
            ? '挑一颗'
            : s.mode === 'sync'
              ? '暗选'
              : s.p === 0
                ? '落黑棋'
                : '落白棋';
  if (p.remote) return me ? '你来' + word : '等 TA ' + word;
  if (g.scope === 'solo') return '你来' + word;
  return Array.from(names[seat]).slice(0, 3).join('') + word;
}
function activityText(p, g) {
  const s = g.position,
    app = p.app,
    r = s.result,
    mine = app.room.seat;
  if (p.note) return p.note;
  if (p.exampleLesson) return p.exampleLesson;
  if (p.remote && app.cloudError) return '网络暂时没连上，棋局已留在棋室';
  if (p.remote && app.busy)
    return Date.now() - app.sentAt < C.motion.slow ? '正在同步这一步…' : '网络有点慢，正在核对这一步';
  if (r) {
    if (p.remote && g.ready[mine]) return '你已准备，等另一半点头';
    if (p.remote && g.ready[1 - mine]) return '另一半还想和你接着玩';
    if (r.why === 'bridge') return '两条五连在 ' + P.loc(r.heart) + ' 相遇了';
    if (r.why === 'miss') return '还差一点，下次换个缺口试试';
    if (r.why === 'cap') return '42 手结束，你们都守住了';
    if (s.mode === 'sync' && g.scope !== 'solo' && r.winner === 3 && s.matches >= 2)
      return '一起点灯成功 · 你们相遇了 ' + s.matches + ' 次';
    if (s.mode === 'sync') return '一起选中同一个点 ' + s.matches + ' 次';
    if (s.mode === 'join') return r.winner === 1 ? '你们合下的黑棋连成了五子' : '这次白鹭先一步，再挑战它吧';
    if (!r.winner) return '棋盘已满，这一盘不分胜负';
    return (r.winner === 1 ? '黑棋' : '白棋') + '在 ' + P.loc(s.last.at[0]) + ' 连成五子';
  }
  if (s.stage === 'pass') return '等上一位移开视线，再接过手机';
  if (p.remote && g.undoBy === mine) return '已请 TA 退一步，继续落子会取消请求';
  if (p.remote && g.undoBy === 1 - mine) return '另一半想重下这一步';
  if (s.stage === 'reveal') {
    if (p.remote && g.locked[mine]) return '等 TA 看完这一轮，一起继续';
    if (s.last.same) return P.loc(s.last.black) + ' 变成了共用的同心子';
    return '黑棋 ' + P.loc(s.last.black) + '　白棋 ' + P.loc(s.last.white) + ' · 同时落下';
  }
  if (p.remote && s.mode === 'sync' && g.locked[mine]) return '另一半选好后，两颗棋一起亮出来';
  if (p.remote && !P.canChoose(g, mine)) {
    const last = s.last && s.last.at && s.last.at.map(P.loc).join('、');
    return app.isPartnerHere()
      ? last
        ? '上手 ' + last + ' · 轮到另一半了'
        : '等 TA 下好这一手'
      : 'TA 暂时不在，随时都能接着下';
  }
  if (p.selection.length) {
    if (s.stage === 'row') return '选中第 ' + (1 + P.row(p.selection[0])) + ' 行，搭档将定落点';
    if (P.needsPair(s))
      return (
        '已选 ' +
        p.selection.map(P.loc).join('、') +
        (p.selection.length === 1 ? '，再挑一处' : '，再点原位可改选')
      );
    if (P.outgoing(s) >= 0) return '先移走 ' + P.loc(P.outgoing(s)) + '，再落 ' + P.loc(p.selection[0]);
    if (s.mode === 'sync') return '已选 ' + P.loc(p.selection[0]) + '，锁定后不能悔棋';
    return '已选 ' + P.loc(p.selection[0]) + '，再点一次确认';
  }
  if (s.mode === 'bridge') {
    const n = P.bridges[g.level].limit;
    return '共用同一颗金心 · 黑剩 ' + (n - Math.ceil(s.n / 2)) + ' 颗，白剩 ' + (n - Math.floor(s.n / 2)) + ' 颗';
  }
  if (s.mode === 'join')
    return s.stage === 'row'
      ? '点一条横线，让搭档来选列'
      : (s.cue ? '搭档想「' + s.cue + '」 · ' : '') + '请在第 ' + (s.band + 1) + ' 行选一个空点';
  if (s.mode === 'sync')
    return g.scope === 'local'
      ? '先别让另一半看到你的选择'
      : g.scope === 'solo'
        ? '小兔已选好，现在轮到你了'
        : g.locked[1 - mine]
          ? 'TA 选好啦，等你一起亮棋'
          : '选个空点，看看会不会想到一起';
  if (s.mode === 'offer')
    return s.stage === 'choose'
      ? '替' + (s.p === 1 ? '黑棋' : '白棋') + '挑位置 · 只选金圈里的一个'
      : P.needsPair(s)
        ? '双选轮 · 给自己的棋挑两个空点'
        : '这一手，你自己决定落点';
  return P.outgoing(s) >= 0
    ? '金圈里的 ' + P.loc(P.outgoing(s)) + ' 将先离开棋盘'
    : '各留八颗 · 第九颗会带走最早那颗';
}
function confirmLabel(p, g) {
  const s = g.position,
    app = p.app,
    r = s.result;
  if (p.remote && app.cloudError) return '重新连接';
  if (p.remote && app.busy) return '正在同步';
  if (r) {
    if (p.example) return '再试一次';
    if (p.remote && g.ready[app.room.seat]) return '我已准备';
    if (s.mode === 'bridge')
      return r.why === 'miss' ? '重试这关' : g.level === 4 ? (p.remote ? '再走一遍' : '回到选关') : '下一关';
    return '再来一局';
  }
  if (p.remote && g.undoBy === 1 - app.room.seat) return '回应悔棋';
  if (p.remote && !P.canChoose(g, app.room.seat)) return app.isPartnerHere() ? '等另一半' : '微信提醒 TA';
  if (s.stage === 'pass') return '我接到手机了';
  if (s.stage === 'reveal') return '下一轮';
  if (s.stage === 'row') return p.selection.length ? '确认第 ' + (P.row(p.selection[0]) + 1) + ' 行' : '请先选行';
  if (s.mode === 'sync')
    return p.selection.length
      ? s.stage === 'hide' && g.scope === 'local'
        ? '锁定并交接'
        : '锁定这一手'
      : '请先暗选';
  if (P.needsPair(s)) return p.selection.length === 2 ? '交给 TA 选' : '挑两处 ' + p.selection.length + '/2';
  return p.selection.length
    ? (s.stage === 'choose' ? '留在 ' : '落在 ') + P.loc(p.selection[0])
    : s.stage === 'choose'
      ? '请二选一'
      : '请先选点';
}

function seatLine(v, p, g, y) {
  const names = p.names(g),
    s = g.position,
    mine = p.remote ? p.app.room.seat : g.black,
    w = v.w;
  const wing = clamp((w - 138) / 2, 82, 135);
  const active = P.actor(g);
  const both = s.mode === 'sync' && !s.result && p.remote;
  v.rect(12, y, w - 24, 62, C.surface, 16, '#c3d0bb');
  [mine, 1 - mine].forEach((seat, k) => {
    const left = k ? w - 12 - wing : 12;
    const x = left + wing / 2;
    const role = s.mode === 'join' ? (seat === g.black ? '先选行' : '搭档') : seat === g.black ? '黑棋' : '白棋';
    const on = !s.result && (both ? !g.locked[seat] : active === seat);
    const text = p.remote && seat === mine ? '我' : names[seat];
    const dot = s.mode === 'join' || seat === g.black ? 1 : 2;
    const width = wing - 26;
    v.text(text, x, y + 19, 14, { ...center, weight: on ? 680 : 500, width: wing - 6 });
    const tag =
      both && g.locked[seat]
        ? s.stage === 'reveal'
          ? '准备好'
          : '已锁定'
        : s.mode === 'join' && !s.result
          ? (active === seat) === (s.stage === 'row')
            ? '选行'
            : '选列'
          : role;
    v.stone(x - 19, y + 42, 5.5, dot);
    v.text(tag, x + 8, y + 42, 11, { ...center, color: on ? C.jade : C.mute, width });
    if (on) v.rect(x - 13, y + 59, 26, 3, C.jade, 1);
  });
  const mid = v.w / 2;
  const title = turn(p, g);
  const middle = w - 2 * wing - 24;
  const n = s.result || s.stage === 'reveal' ? s.n : s.n + 1;
  const lamps = !p.example && g.kind === 'sync' && g.scope !== 'solo';
  const sub = p.example
    ? '同屏示例'
    : g.kind === 'bridge'
      ? P.bridges[g.level].name + ' · ' + (g.level + 1) + '/5'
      : g.kind === 'tide'
        ? '第 ' + n + ' / 42 手'
        : g.kind === 'sync'
          ? lamps
            ? s.matches >= 2
              ? '两盏已亮'
              : '点灯 ' + s.matches + '/2'
            : '相遇 ' + s.matches + ' 次'
          : '第 ' + n + (g.kind === 'join' ? ' 轮' : ' 手');
  v.text(title, mid, y + 20, clamp((middle - 4) / Math.max(1, Array.from(title).length), 13, 18), {
    ...center,
    title: true,
    weight: 670,
    width: middle,
  });
  if (lamps) {
    for (let k = 0; k < 2; k++) {
      const lit = s.matches > k,
        x = mid - 36 + k * 14;
      v.line(x, y + 34, x, y + 52, lit ? gold : C.line, 1.2);
      v.circle(x, y + 43, 5, lit ? '#f1bc50' : C.surface, lit ? gold : '#a5b5a7', 1);
      if (lit) v.circle(x - 1, y + 42, 1.8, C.ivory);
    }
  }
  v.text(sub, mid + (lamps ? 14 : 0), y + 43, 12, { ...center, color: gold, width: middle - (lamps ? 28 : 0) });
}
function duelButtons(v, p, g, foot, x, w) {
  const a = p.app,
    s = g.position,
    waiting = p.remote && !P.canChoose(g, a.room.seat);
  const side = clamp(w * 0.21, 57, 77),
    gap = 7;
  const incoming = p.remote && g.undoBy === 1 - a.room.seat;
  const ready = p.remote && g.ready[a.room.seat];
  const offline = p.remote && a.cloudError;
  const hint = activityText(p, g);
  v.text(hint, v.w / 2, foot + 15, Math.min(14, Math.max(11, w / Math.max(1, Array.from(hint).length))), {
    ...center,
    weight: p.note || offline ? 600 : 480,
    color: p.note || offline ? '#8a451e' : C.deepJade,
    width: w,
  });
  const y = foot + 34;
  let confirm = null;
  if (offline) confirm = () => a.refresh();
  else if (s.result) confirm = ready ? null : () => p.again();
  else if (incoming) confirm = () => p.answerUndo(g);
  else if (p.confirmable()) confirm = () => p.commit();
  else if (waiting && !a.isPartnerHere()) confirm = () => a.share('想你啦，回来接着下' + p.title, 'duet=' + g.id);
  if (p.remote && a.busy) confirm = null;
  if (s.result) {
    if (ready) v.button('duet-unready', '撤回', x, y, side, 48, a.busy ? null : () => p.setReady(g, false));
    else
      v.button('duet-finish', p.example ? '返回' : '回棋室', x, y, side, 48, () =>
        p.example ? p.back() : a.go('home')
      );
    v.button('duet-replay', p.example ? '提示' : '回看', x + w - side, y, side, 48, () =>
      p.example ? a.toast(p.example.tip) : p.openMemory(g, 'duet')
    );
  } else {
    const undo = !p.remote && s.mode !== 'sync' && g.past && g.past.length;
    const cancel = p.selection.length;
    const act = cancel ? () => p.clearPick() : undo ? () => p.undo() : () => p.showRules();
    v.button('duet-clear', cancel ? '取消' : undo ? '退一步' : '规则', x, y, side, 48, act);
    const cue =
      s.mode === 'join' &&
      s.stage === 'row' &&
      p.canPick() &&
      !p.example &&
      g.scope !== 'solo' &&
      v.bottom - (foot + 91) < 44;
    let right, action;
    if (s.mode === 'bridge') {
      right = '提示';
      action = () => p.hint();
    } else if (p.example) {
      right = p.exampleStep ? '跟着走' : '重试';
      action = () => p.follow();
    } else if (cue) {
      right = p.cue || '暗号';
      action = () => p.chooseCue();
    } else if (p.remote) {
      right = '提醒';
      action = () => a.share('留了一盘' + p.title + '，等你有空', 'duet=' + g.id);
    } else if (cancel || undo) {
      right = '规则';
      action = () => p.showRules();
    } else {
      right = '重来';
      action = () => p.restart();
    }
    v.button('duet-aux', right, x + w - side, y, side, 48, action);
  }
  v.button(
    'duet-confirm',
    confirmLabel(p, g),
    x + side + gap,
    y,
    w - 2 * (side + gap),
    48,
    confirm,
    confirm && !ready ? 'primary' : 'quiet'
  );
}
function duet(v, p) {
  const a = p.app,
    g = p.session,
    y = v.top - 4;
  if (!g) {
    v.pageTitle('棋桌已收好', () => a.go('home'));
    return;
  }
  const s = g.position,
    cover = s.stage === 'pass';
  const title = p.example ? p.example.name : p.info.name;
  const incoming = a.room.offer && a.room.offer.by !== a.room.seat;
  v.button('duet-back', '返回', 12, y, 69, 44, () => p.back(), 'flat', 'back');
  if (!p.remote && incoming && !cover) {
    const offer = a.room.offer;
    v.button(
      'duet-incoming-' + offer.id,
      'TA 约你 · 查看',
      84,
      y,
      v.w - 168,
      44,
      () => a.acceptOffer(offer),
      'primary'
    );
  } else if (!p.remote && p.table && !cover) {
    v.button('return-duet', 'TA 在等你', 84, y, v.w - 168, 44, () => p.resume(), 'primary');
  } else if (!p.remote && a.room.game && !cover) {
    v.button('return-game', '去赴约', 84, y, v.w - 168, 44, () => a.resumeRemote(), 'primary');
  } else v.text(title, v.w / 2, y + 22, 21, { ...center, title: true, weight: 650, width: v.w - 168 });
  v.button('duet-menu', '菜单', v.w - 76, y, 64, 44, () => p.menu(), 'flat');
  const available = v.bottom - y;
  const extra = clamp(available - v.w - 199, 0, 132);
  const seats = y + 48 + Math.floor(extra * 0.08);
  seatLine(v, p, g, seats);
  const size = Math.min(v.w - 20, available - 209);
  const left = (v.w - size) / 2,
    top = seats + 71 + extra * 0.19;
  const foot = top + size + 3 + extra * 0.09;
  if (cover) {
    const next = p.names(g)[P.actor(g)];
    v.rect(left, top, size, size, C.tint, 21, C.line);
    v.avatar(v.w / 2, top + size * 0.27, next, P.actor(g), size * 0.22, p.names(g)[1 - P.actor(g)]);
    v.text('请把手机交给' + next, v.w / 2, top + size * 0.5, 21, {
      ...center,
      title: true,
      weight: 660,
      width: size - 26,
    });
    v.text('上一位的选择已藏好', v.w / 2, top + size * 0.62, 14, { ...center, color: C.mute });
    v.button(
      'take-over',
      '我接到手机了',
      left + size * 0.19,
      top + size * 0.72,
      size * 0.62,
      47,
      () => p.commit(),
      'primary'
    );
    v.text('等 TA 移开视线再开始', v.w / 2, foot + 28, 13, { ...center, color: C.mute });
    return;
  }
  const chosen = p.selection;
  const band = s.stage === 'row' && chosen.length ? P.row(chosen[0]) : s.stage === 'col' ? s.band : -1;
  const color = s.mode === 'sync' ? 0 : s.mode === 'join' ? 1 : s.stage === 'choose' ? 2 - s.p : s.p + 1;
  const gone = s.result ? -1 : P.outgoing(s);
  v.board(left, top, size, {
    count: 9,
    cells: s.board,
    band,
    gone,
    interactive: !s.result && p.canPick() && s.stage !== 'reveal',
    pair: s.pair,
    selected: s.stage === 'row' ? [] : chosen,
    previewColor: color,
    last: s.last && s.last.at,
    lines: s.result && s.result.lines,
  });
  duelButtons(v, p, g, foot, Math.max(14, left), Math.min(v.w - 28, size));
  const bottom = foot + 91;
  if (v.bottom - bottom >= 44) {
    if (g.kind === 'join' && s.stage === 'row' && p.canPick() && !p.example && g.scope !== 'solo') {
      v.text('给搭档一个字', v.w / 2 - 39, bottom + 22, 13, { align: 'right', color: C.mute });
      ['攻', '守'].forEach((word, i) =>
        v.button(
          'cue-' + i,
          word,
          v.w / 2 - 24 + i * 62,
          bottom,
          55,
          44,
          () => {
            p.cue = p.cue === word ? '' : word;
            a.redraw();
          },
          p.cue === word ? 'primary' : 'quiet'
        )
      );
    } else {
      const detail = p.example
        ? p.exampleLesson
          ? '可以回到开头，也可以自己换个点再试试。'
          : p.example.tip
        : s.result
          ? '这份回忆不计入普通棋局胜负'
          : titles[g.scope] + ' · 不限时';
      paragraph(v, detail, 22, bottom + 15, v.w - 44, 12, 18, 2);
    }
  }
}

function memories(v, p) {
  const a = p.app,
    x = 22,
    w = v.w - x * 2,
    y = v.top + 53;
  v.pageTitle('我们的回忆', () => a.go(p.memoryBack || 'archive'));
  const list = y + 55;
  v.scroll('memories', y, v.bottom, list + 68 * p.diary.length + 70, () => {
    if (p.error)
      v.button('reload-memories', p.error, x, y, w, 44, async () => {
        const visit = a.navigationVersion;
        if (!(a.room.playVersion >= 1)) await a.refresh();
        if (visit === a.navigationVersion) p.memories(p.memoryBack);
      });
    else
      v.text(p.loading ? '正在和棋室核对…' : '留下我们一起走过的棋，不计普通对弈胜负', x, y + 22, 13, {
        color: C.mute,
        width: w,
      });
    if (!p.diary.length && !p.loading && !p.error) {
      v.text('下完一局，就有了第一份回忆', v.w / 2, list + 42, 16, { ...center, title: true, weight: 620 });
      v.button('empty-plays', '去一起玩', x, list + 87, w, 48, () => p.showHub(), 'primary');
    }
    p.diary.forEach((item, k) => {
      const y0 = list + 68 * k;
      if (y0 + v.offset < y - 68 || y0 + v.offset > v.bottom) return;
      const id = 'memory-' + item.id;
      if (a.pressed === id) v.rect(x - 7, y0, w + 14, 67, C.tint, 11);
      emblem(v, item.kind, x + 18, y0 + 33, 0.87);
      v.text(description(item.kind, item.level), x + 48, y0 + 21, 16, { weight: 640, width: w - 115 });
      const when = new Date(item.ended + 8 * 3600000).toISOString().slice(5, 16).replace('T', ' ');
      v.text(when + ' · ' + (item.personal ? '配对前 · 仅本机' : titles[item.scope]), x + 48, y0 + 46, 12, {
        color: C.mute,
        width: w - 68,
      });
      const r = item.result;
      const tag =
        r.why === 'miss'
          ? '再试试'
          : r.why === 'bridge'
            ? '已搭好'
            : r.winner === 3
              ? '双赢'
              : item.count + (['sync', 'join'].includes(item.kind) ? ' 轮' : ' 手');
      v.text(tag, x + w - 18, y0 + 21, 12, { align: 'right', color: gold });
      v.icon('next', x + w - 3, y0 + 21, C.mute, 0.85);
      v.line(x + 48, y0 + 67, x + w, y0 + 67);
      v.hit(id, x, y0, w, 67, () => p.openMemory(item, 'memories'));
    });
  });
}
function memory(v, p) {
  const a = p.app,
    g = p.memory;
  if (!g) {
    v.pageTitle('暂时没找到这份回忆', () => a.go('archive'));
    return;
  }
  v.pageTitle(description(g.kind, g.level), () => {
    if (p.replayBack === 'duet' && p.session && p.session.id === g.id) a.go('duet');
    else a.go('memories');
  });
  const frame = p.index
    ? g.frames[p.index - 1]
    : P.frame(g.kind === 'bridge' ? P.bridge(g.level) : P.start(g.kind, false, 0));
  const last = p.index === g.frames.length;
  const size = Math.min(v.w - 20, v.bottom - v.top - 205),
    left = (v.w - size) / 2;
  const top = v.top + 91 + Math.max(0, (v.bottom - v.top - size - 205) * 0.38);
  v.text(P.outcome(g, p.names(g)), v.w / 2, top - 26, 20, {
    ...center,
    title: true,
    weight: 630,
    width: v.w - 36,
  });
  v.board(left, top, size, {
    count: 9,
    cells: Array.from(frame.board, Number),
    last: frame.at,
    lines: last && g.position.result.lines,
  });
  const y = top + size + 10;
  const info =
    p.index === 0
      ? '开局'
      : (frame.at || []).map(P.loc).join('、') + (frame.gone >= 0 ? ' · 移走 ' + P.loc(frame.gone) : '');
  const track = Math.max(78, size * .37);
  v.text(info, left + 3, y + 17, 13, { weight: 580, width: size - track - 79 });
  v.timeline('memory-track', left+size-track-68, y+17, track, p.index, g.frames.length);
  v.text(p.index + ' / ' + g.frames.length, left + size - 3, y + 17, 13, { align: 'right', color: C.mute });
  const w = (size - 16) / 3;
  const seek = (index) => {
    p.index = index;
    a.redraw();
  };
  v.button('memory-prev', '上一步', left, y + 43, w, 45, p.index ? () => seek(p.index - 1) : null);
  v.button('memory-start', p.index ? '看开局' : '看结果', left + w + 8, y + 43, w, 45, () =>
    seek(p.index ? 0 : g.frames.length)
  );
  v.button(
    'memory-next',
    '下一步',
    left + w * 2 + 16,
    y + 43,
    w,
    45,
    !last ? () => seek(p.index + 1) : null,
    'primary'
  );
}
module.exports = { stones, emblem, paragraph, wrapText, pages: { plays, playDetail, duet, memories, memory } };
