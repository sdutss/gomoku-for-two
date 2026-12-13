'use strict';
const C = require('./palette');
const R = require('./letter-rules');
const { help, mailOrder, coordinate } = require('./letters');
const { paragraph, wrapText } = require('./together-view');
const centered = { align: 'center' };
const gold = C.ochre;
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const stamp = (t) => new Date(t + 8 * 3600000).toISOString().slice(5, 16).replace('T', '  ');
const short = (name) => Array.from(name).slice(0, 5).join('');
function envelope(v, cx, cy, r, index) {
  const fill = ['#f9f3dd', '#faebdc', '#dfeadc', '#e4ede9'][index];
  const edge = ['#b79051', '#b68563', '#82a182', '#7f9c95'][index];
  const l = cx - r,
    t = cy - r * 0.69;
  v.rect(l, t, 2 * r, 1.38 * r, fill, r * 0.18, edge);
  v.line(l + 2, t + 2, cx, cy + r * 0.13, edge, 1.1);
  v.line(cx, cy + r * 0.13, cx + r - 2, t + 2, edge, 1.1);
  v.line(l + 2, cy + r * 0.69 - 2, cx - r * 0.22, cy, edge, 0.8);
  v.line(cx + r - 2, cy + r * 0.69 - 2, cx + r * 0.22, cy, edge, 0.8);
  v.circle(cx, cy + r * 0.07, r * 0.29, index < 2 ? '#ae5e3c' : '#41705c', C.ivory, 1.1);
  v.icon('heart', cx, cy + r * 0.07, C.ivory, r / 38);
}
function mailState(p, m, local = p.local) {
  if (m.ended) return '已拆信 · 再读一次';
  if (local)
    return (
      '轮到' +
      short((m.seatNames || p.app.names)[m.stage === 'blind' ? (m.locked[m.by] ? 1 - m.by : m.by) : m.turn]) +
      '了'
    );
  return R.canChoose(m, p.app.room.seat) ? '等你回信' : '已寄出 · 等另一半回信';
}
function mailbox(v, p) {
  const a = p.app,
    y = v.top,
    x = 19,
    w = v.w - x * 2,
    m = p.current,
    shortScreen = v.bottom - y < 610;
  v.pageTitle('两个人的信箱', () => a.go(p.back || 'plays'), 84);
  v.button(
    'post-archive',
    p.needsUpdate ? '刷新' : '往来',
    v.w - 82,
    y - 4,
    66,
    44,
    () => (p.local || a.room.access === 'bound' ? p.history() : a.openPair('mailbox')),
    'flat'
  );
  const switchY = y + 52;
  v.segments('box-', [['remote','异地寄信'],['local','同屏传递']], p.local ? 'local' : 'remote',
    x, switchY, w, key => p.box(key === 'local', p.back));
  const top = switchY + 56,
    h = shortScreen ? 69 : 89;
  const before = shortScreen ? 67 : 88;
  v.scroll('mailbox', top, v.bottom, top + before + 4 * h + 42, () => {
    if (p.needsUpdate) {
      v.rect(x, top, w, before - 7, '#f9f5e5', 14, '#dcccab');
      v.text('异地信箱待更新', x + 15, top + (before - 7) / 2 - 11, 16, { weight: 630 });
      v.text('点此重新检查，也可以同屏传递', x + 15, top + (before - 7) / 2 + 13, 12, {
        color: C.mute,
        width: w - 48,
      });
      v.icon('next', x + w - 18, top + (before - 7) / 2);
      v.hit('mail-check', x, top, w, before - 7, () => a.refresh());
    } else if (m) {
      v.rect(x, top, w, before - 7, a.pressed === 'mail-current' ? C.active : C.tint, C.radius.panel);
      envelope(v, x + 31, top + (before - 7) / 2, 18, mailOrder.indexOf(m.kind));
      v.text(R.info(m.kind).name, x + 62, top + (before - 7) / 2 - 11, 17, { title: true, weight: 640 });
      v.text(mailState(p, m), x + 62, top + (before - 7) / 2 + 13, 12, { color: C.deepJade, width: w - 92 });
      v.icon('next', x + w - 18, top + (before - 7) / 2);
      v.hit('mail-current', x, top, w, before - 7, () => p.open(m));
    } else {
      const link = !p.local && a.room.access !== 'bound';
      const draft = mailOrder.some(k => p.draft(k));
      const title = draft ? '有一封信还没写完' : link ? '先配对，再给 TA 寄信' : p.local ? '两个人，一部手机' : '不用等 TA 在线';
      const detail = draft ? '草稿仅保留到这次关闭小游戏' : link
        ? '也可以切到同屏，轮流玩'
        : p.local
          ? '看到交接页再把手机递给对方'
          : '想起 TA 就写一封，等有空再回';
      v.rect(x, top, w, before - 7, '#f9f5e5', 14, '#dcccab');
      v.text(title, x + 15, top + (before - 7) / 2 - 11, 16, { weight: 630 });
      v.text(detail, x + 15, top + (before - 7) / 2 + 13, 12, { color: C.mute, width: w - 50 });
      if (link) {
        v.icon('next', x + w - 18, top + (before - 7) / 2);
        v.hit('mail-pair', x, top, w, before - 7, () => a.openPair('mailbox'));
      }
    }
    mailOrder.forEach((kind, i) => {
      const item = R.info(kind),
        ty = top + before + h * i,
        id = 'letter-' + kind;
      if (a.pressed === id) v.rect(x, ty, w, h - 2, C.tint, 12);
      envelope(v, x + 25, ty + h / 2, 19, i);
      v.text(item.name, x + 59, ty + h / 2 - 12, 19, { title: true, weight: 650 });
      v.text(p.draft(kind) ? '有草稿' : item.tag, x + w - 20, ty + h / 2 - 12, 12, {
        align: 'right',
        color: gold,
      });
      v.icon('next', x + w - 5, ty + h / 2 - 12);
      v.text(item.headline, x + 59, ty + h / 2 + 14, v.w < 355 ? 12 : 13, { color: C.mute, width: w - 59 });
      v.line(x + 59, ty + h - 1, x + w, ty + h - 1);
      v.hit(id, x, ty, w, h, () => p.detail(kind));
    });
    v.text('来信和棋局互不影响，随时可以接着玩', v.w / 2, top + before + 4 * h + 22, 12, {
      ...centered,
      color: C.mute,
      width: w,
    });
  });
}
function post(v, p) {
  const a = p.app,
    y = v.top + 54,
    x = 20,
    w = v.w - 40,
    m = p.current;
  v.pageTitle(p.title, () => a.go('mailbox'));
  const shortScreen = v.bottom - y < 550;
  const top = y + (shortScreen ? 147 : 204);
  const bottom = v.bottom - (p.needsUpdate ? 86 : 67);
  const selected = R.info(p.kind),
    limit = selected.fromRecord;
  const link = !p.local && a.room.access !== 'bound';
  const active = m && !m.ended;
  v.scroll('post', y, bottom, top + 217, () => {
    const h = top - y - 13;
    v.rect(x, y, w, h, C.base, C.radius.panel);
    envelope(v, v.w / 2, y + h * 0.39, shortScreen ? 42 : 57, mailOrder.indexOf(p.kind));
    v.text(selected.headline, v.w / 2, y + h * 0.81, shortScreen ? 15 : 17, {
      ...centered,
      title: true,
      weight: 630,
      width: w - 20,
    });
    v.text('怎么玩', x, top + 14, 17, { weight: 650 });
    paragraph(v, help[p.kind], x, top + 45, w, 14, 23, 5);
    const note = p.local
      ? '同屏换人时，先等交接页出现。'
      : limit
        ? '只用棋局的副本，原谱和战绩保持不变。'
        : '每句话最多 36 个字。未拆开的内容不会提前显示给 TA。';
    paragraph(v, note, x, top + 159, w, 13, 20, 3);
  });
  const label = link
    ? '邀请另一半'
    : active
      ? '接着读「' + R.info(m.kind).name + '」'
      : limit
        ? '选一盘棋'
        : p.draft(p.kind)
          ? '继续写草稿'
          : p.kind === 'draw'
            ? '画给 TA 猜'
            : '写第一封信';
  if (p.needsUpdate)
    v.text('异地信箱待更新，配对仍保留', v.w / 2, v.bottom - 71, 13, { ...centered, color: C.deepJade, width: w });
  v.button('post-start', p.needsUpdate ? '重新检查' : label, x, v.bottom - 54, w, 49, () => p.start(), 'primary');
}
function postList(v, p) {
  const a = p.app,
    pick = a.page === 'postPick',
    rows = pick ? p.records : p.archive;
  const x = 20,
    w = v.w - 40,
    top = v.top + 55;
  v.pageTitle(pick ? '挑一盘旧棋' : '我们的往来', () => a.go(pick ? 'post' : 'mailbox'));
  const head = pick ? 106 : 48;
  v.scroll(a.page, top, v.bottom, top + head + rows.length * 60 + 118, () => {
    v.text(
      pick
        ? '只用棋局副本，不影响原谱和战绩'
        : p.local
          ? '最近 12 封 · 仅保存在本机'
          : '最近 24 封 · 你们两人可见',
      x,
      top + 16,
      13,
      { color: C.mute, width: w }
    );
    if (pick)
      v.button(
        'post-example',
        '先试一盘示例棋谱',
        x,
        top + 39,
        w,
        48,
        () => p.requestOld({ example: true }),
        'quiet',
        'next'
      );
    rows.forEach((row, i) => {
      const y = top + head + i * 60;
      if (y + v.offset + 60 < top || y + v.offset > v.bottom) return;
      const label = pick
        ? (row.source === 'remote' ? '异地对弈' : '同屏对弈') + ' · ' + row.count + ' 手'
        : R.info(row.kind).name;
      v.row(
        'post-row-' + row.id,
        x,
        y,
        w,
        label,
        stamp(row.ended),
        () => (pick ? p.requestOld(row) : p.open(row)),
        '',
        (cx, cy) =>
          pick ? v.stone(cx, cy, 10, row.black + 1) : envelope(v, cx, cy, 13, mailOrder.indexOf(row.kind))
      );
    });
    const bottom = top + head + rows.length * 60 + 9;
    if (p.error) v.button('post-retry', p.error, x, bottom, w, 47, () => (pick ? p.pickRecords(!!p.records.length) : p.history()));
    else if (p.loading) v.text('正在打开…', x, bottom + 20, 13, { color: C.mute });
    else if (pick && p.more) v.button('post-more', '更多旧谱', x, bottom, w, 46, () => p.pickRecords(true));
    else if (!rows.length)
      v.text(pick ? '下完第一盘正式对局，就可以从旧谱出题' : '读完的信会收在这里', x, bottom + 20, 13, {
        color: C.mute,
        width: w,
      });
  });
}
function postPages(v, p) {
  const a = p.app,
    g = p.g,
    x = 20,
    w = v.w - 40,
    top = v.top + 56;
  v.pageTitle('一手一封信', () => {
    a.go('letter');
    p.respond(a.room, a.room);
  });
  if (!g) return;
  v.scroll('postPages', top, v.bottom, top + g.pages.length * 64 + 20, () => {
    g.pages
      .slice()
      .reverse()
      .forEach((entry, index) => {
        const i = g.pages.length - 1 - index,
          y = top + 64 * index;
        if (y + v.offset + 64 < top || y + v.offset > v.bottom) return;
        v.row(
          'post-page-' + i,
          x,
          y,
          w,
          '第 ' + (i + 1) + ' 手 · ' + p.names[entry.by],
          entry.words[entry.points.indexOf(entry.i)],
          () => p.readPage(i),
          coordinate(g, entry.i)
        );
      });
  });
}

function prompt(p, g) {
  const seat = p.seat,
    names = p.names,
    me = p.local ? short(names[seat]) : '你';
  const reveal = g.guesses && g.guesses.map((i) => coordinate(g, i)).join('、');
  if (g.stage === 'done') {
    if (g.kind === 'draw') return ['画的是「' + g.message + '」', '猜的是「' + g.guess + '」'];
    if (g.kind === 'note')
      return [
        g.winner === null ? '这一盘和棋' : short(names[g.winner]) + '连成五子',
        '两个人写了 ' + g.pages.length + ' 封信，点「读信」回看',
      ];
    if (g.kind === 'save')
      return [
        g.solved ? '一起守住了' : '换个角度再看一眼',
        '选了 ' + reveal + ' · 挡在 ' + coordinate(g, g.original) + ' 就好',
      ];
    return ['原来下在 ' + coordinate(g, g.original), '你们猜了 ' + reveal + (g.use != null ? ' · 已试走' : '')];
  }
  if (g.stage === 'blind' && !p.mine) return ['已锁定，等 TA 一起揭晓', '可以先离开，下一次从信箱回来'];
  if (g.stage === 'blind' && g.kind === 'save') {
    const defend = g.defender === seat;
    return [
      me + (defend ? '换到防守方' : '换到进攻方'),
      (g.attack === 1 ? '黑棋' : '白棋') + '已有四颗，' + (defend ? '哪里能挡住？' : '哪一手能连五？'),
    ];
  }
  if (g.stage === 'blind')
    return [me + '猜最后一手', '轮到' + (g.moves.length % 2 ? '白棋' : '黑棋') + '了，那天会下在哪里？'];
  if (g.stage === 'reveal')
    return [
      '那天落在 ' + coordinate(g, g.original),
      '你们猜了 ' + reveal + (p.mine ? ' · 还能试走三手' : ' · 等 TA 选走法'),
    ];
  if (g.stage === 'continue')
    return [(p.mine ? me : 'TA') + '来接着下', '剩 ' + g.remaining + ' 手 · 这次试走不会改变原局'];
  if (g.kind === 'draw') {
    if (g.stage === 'write') return ['七颗棋，画一段回忆', '已画 ' + p.selected.length + ' / 7 · 再点原位可拿走'];
    if (g.stage === 'ask')
      return p.mine
        ? [me + '可以问一个问题', '让 TA 用“是”或“不是”回答你']
        : ['你的画已经寄出', '另一半提问后，你再回答'];
    const answer = typeof g.answer === 'boolean' ? (g.answer ? '是' : '不是') : '';
    if (g.stage === 'answer') return [p.mine ? '只回答“是”或“不是”' : '问题已寄出', g.question];
    return [p.mine ? '现在猜猜那一天' : 'TA 正在猜', g.question + '　' + answer];
  }
  if (g.stage === 'choose')
    return p.mine
      ? [me + '来挑一个位置', '替 TA 留下一颗，才能拆开两句话']
      : ['两句话已经寄出', '等 TA 选好再一起拆信'];
  const last = g.pages.length ? g.pages[g.pages.length - 1] : null;
  return [
    p.mine ? me + '替自己选位置' : '等 TA 留下两个位置',
    last ? '上一手留在 ' + coordinate(g, last.i) + ' · 点「读信」看想法' : '选好两个空点，再各写一句心里话',
  ];
}
function mainLabel(p, g) {
  if (g.ended) return '回到信箱';
  if (p.disconnected) return '重新连接';
  if (p.busy) return p.loading ? '正在拆信…' : Date.now()-p.app.sentAt >= C.motion.slow ? '正在核对…' : '正在寄出…';
  if (p.conflict) return '先看来信';
  if (!p.mine) return '微信提醒 TA';
  if (g.stage === 'reveal') return '选走法';
  if (g.stage === 'blind') return '锁定猜测';
  if (g.stage === 'continue') return '确认落子';
  if (g.stage === 'choose') return '选好拆信';
  if (g.stage === 'answer') return '送出回答';
  if (!p.needsText) return p.local ? '写好交接' : '寄给 TA';
  if (g.stage === 'ask') return '写下问题';
  if (g.stage === 'guess') return '写下猜测';
  if (g.kind === 'note') return p.selected.length < p.count ? '挑两个点' : '给落点写信';
  return p.selected.length === 7 ? '写下答案' : '选七个点';
}
function letter(v, p) {
  const a = p.app,
    y = v.top - 4,
    mid = v.w / 2,
    g = p.g;
  v.pageTitle(p.title, () => p.leave(), 85);
  v.button('letter-menu', '菜单', v.w - 82, y, 66, 44, () => p.menu(), 'flat');
  if (p.error || !g) {
    envelope(v, mid, y + 125, 44, mailOrder.indexOf(p.kind));
    v.text(p.error || '正在拆信…', mid, y + 200, 16, { ...centered, width: v.w - 40 });
    if (p.error)
      v.button('letter-reload', '再试一次', 42, y + 237, v.w - 84, 47, () => p.fetch(p.fetchTarget), 'primary');
    return;
  }
  if (p.cover) {
    const partner = p.names[p.seat],
      top = y + 64,
      available = v.bottom - top;
    v.rect(17, top, v.w - 34, available - 16, C.tint, 18, C.line);
    v.avatar(mid, top + available * 0.25, partner, p.seat, 74);
    v.text('把手机交给' + partner, mid, top + available * 0.44, 21, {
      ...centered,
      title: true,
      weight: 660,
      width: v.w - 55,
    });
    v.text('已收好上一位的选择', mid, top + available * 0.54, 14, { ...centered, color: C.mute });
    v.button(
      'post-take',
      '我接到手机了',
      49,
      top + available * 0.69,
      v.w - 98,
      49,
      () => {
        p.cover = false;
        a.redraw();
      },
      'primary'
    );
    return;
  }
  const available = v.bottom - y;
  const margin = 14;
  const compact = available < v.w + 240;
  const [title, sub] = prompt(p, g);
  const ty = y + 49;
  const width = v.w - 54;
  const story = g.kind === 'draw' && g.question;
  const titleSize = story && g.ended ? (compact ? 15 : 17) : compact ? 16 : 18;
  const subSize = story ? (compact ? 13 : 14) : compact ? 12 : 13;
  const heading = story ? wrapText(v, title, width - 4, titleSize, 650) : [title];
  const detail = story ? wrapText(v, sub, width - 4, subSize) : [sub];
  const lead = titleSize + 6,
    line = subSize + 6;
  const body = heading.length * lead + detail.length * line;
  const h = story ? body + (compact ? 17 : 24) : compact ? 50 : 66;
  const base = 49 + h + (compact ? 7 : 11);
  const size = Math.min(v.w - 20, available - base - 104);
  const top = y + base + clamp((available - size - base - 104) * 0.18, 0, 32);
  const left = (v.w - size) / 2;
  const start = ty + (h - body) / 2;
  v.rect(margin, ty, v.w - margin * 2, h, C.base, C.radius.panel);
  heading.forEach((part, n) =>
    v.text(part, mid, start + (n + 0.5) * lead, titleSize, {
      ...centered,
      weight: 650,
      title: !story,
      width,
    })
  );
  detail.forEach((part, n) =>
    v.text(part, mid, start + heading.length * lead + (n + 0.5) * line, subSize, {
      ...centered,
      color: C.mute,
      width,
    })
  );
  if ((g.kind === 'draw' && g.question) || g.guesses)
    v.hit('letter-conversation', margin, ty, v.w - 28, h, () => p.readStory());
  const interactive = !!(p.mine && p.count && !p.busy);
  const ref = g.stage === 'reveal' || (g.ended && g.kind === 'tomorrow' && g.use == null);
  if (g.size === 9) {
    const cells = Array(81).fill(0);
    for (const move of g.moves) cells[move.i] = move.color;
    const last = g.moves[g.moves.length - 1];
    v.board(left, top, size, {
      count: 9,
      cells,
      interactive,
      pair: g.options,
      selected: p.selected,
      previewColor: g.kind === 'draw' ? 1 : (g.moves.length % 2) + 1,
      last: last && g.kind === 'note' ? [last.i] : [],
      lines: g.line ? [g.line] : [],
    });
  } else {
    const i = ref ? g.original : p.selected[0];
    const preview =
      i === undefined
        ? null
        : {
            i,
            color:
              g.stage === 'blind' && g.kind === 'save'
                ? g.defender === p.seat
                  ? 3 - g.attack
                  : g.attack
                : (g.moves.length % 2) + 1,
          };
    v.board(left, top, size, { moves: g.moves, interactive, preview, line: g.line });
  }
  const foot = Math.min(v.bottom - 96, top + size + clamp((v.bottom - top - size - 97) * 0.4, 2, 36));
  const x = 15,
    w = v.w - 30,
    side = clamp(w * 0.215, 60, 80);
  const answer = g.stage === 'answer' && p.mine && !p.busy;
  const edit = p.texts.length > 0;
  const status =
    p.disconnected && !g.ended
      ? '网络断开了，已保留你的选择'
      : p.conflict
        ? '你们都在写信，先读 TA 寄来的那封'
        : p.note ||
          (p.busy
            ? '正在和棋室核对…'
            : edit
              ? p.preview.join(' · ')
              : g.ended
                ? '已收在往来里 · 不计入战绩'
                : !p.mine
                  ? '不用等在这里，随时能接着玩'
                  : g.stage === 'continue'
                    ? '预选后点确认落子'
                    : g.stage === 'blind'
                      ? '各自选好再揭晓，不用报坐标'
                      : g.stage === 'write' && g.kind === 'note'
                        ? '已选 ' + p.selected.length + ' / ' + p.count + ' · 再点原位改选'
                        : g.stage === 'choose'
                          ? '点金圈替 TA 选一个位置'
                          : '寄出前只有你能看到内容');
  if (answer) {
    [true, false].forEach((yes, index) => {
      const width = (w - 10) / 2;
      v.button(
        yes ? 'letter-yes' : 'letter-no',
        yes ? '是' : '不是',
        x + index * (width + 10),
        foot - 2,
        width,
        44,
        () => {
          p.answer = yes;
          a.redraw();
        },
        p.answer === yes ? 'primary' : 'quiet'
      );
    });
  } else {
    v.text(status, mid, foot + 19, 13, {
      ...centered,
      width: w - 5,
      color: p.note || p.disconnected ? '#943f24' : C.deepJade,
    });
    if (edit)
      v.hit('letter-check', x, foot, w, 39, () =>
        a.wx.showModal({ title: '寄出前再看一眼', content: p.preview.join('\n\n'), showCancel: false })
      );
  }
  const by = foot + 45;
  const canRead = g.kind === 'note' ? g.pages.length > 0 : !!(g.question || g.guesses);
  const main = g.ended
    ? () => p.leave()
    : p.disconnected
      ? () => a.refresh()
      : p.busy
        ? null
        : p.conflict
          ? () => p.readFirst()
          : !p.mine
            ? () => p.share()
            : p.ready
              ? () => p.submit()
              : null;
  const clear = () => {
    p.clear();
    a.redraw();
  };
  v.button(
    'letter-left',
    edit ? '改字' : p.selected.length ? '重选' : '玩法',
    x,
    by,
    side,
    47,
    p.busy ? null : edit ? () => p.editText() : p.selected.length ? clear : () => p.info()
  );
  v.button(
    'letter-main',
    mainLabel(p, g),
    x + side + 6,
    by,
    w - 2 * (side + 6),
    47,
    main,
    main ? 'primary' : 'quiet'
  );
  v.button(
    'letter-right',
    canRead ? (g.kind === 'note' ? '读信' : '对话') : '信箱',
    x + w - side,
    by,
    side,
    47,
    canRead ? () => p.readStory() : () => p.leave()
  );
  if (v.bottom - by > 94)
    v.text(p.local ? '同屏 · 换人时会遮住棋盘' : '异地 · 随时可在信箱接着读', mid, by + 76, 12, {
      ...centered,
      color: C.mute,
    });
}
module.exports = { envelope, mailState, pages: { mailbox, post, postPick: postList, postArchive: postList, postPages, letter } };
