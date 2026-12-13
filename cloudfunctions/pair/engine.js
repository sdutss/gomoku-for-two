/* 纯规则层。所有坐标均为行优先的一维索引，黑先。 */
const cards = ['撒娇', '炸弹', '交换', '冰冻', '加时', '保护', '爱心']
const gifts = [
  '奶茶券',
  '抱抱券',
  '做饭券',
  '电影券',
  '按摩券',
  '女王体验券',
  '免罚券',
  '神秘愿望券',
]
function check(ok, msg = '操作已失效，请刷新') {
  if (!ok) throw Error(msg)
}
function str(v, max = 64) {
  check(typeof v === 'string' && v.trim() && v.length <= max, '内容为空或太长')
  return v.trim()
}
function date(t) {
  return new Date(t + 28800000).toISOString().slice(0, 10)
}
function stats() {
  return {
    n: 0,
    w: 0,
    l: 0,
    d: 0,
    run: 0,
    best: 0,
    lost: 0,
    back: 0,
    ask: 0,
    yes: 0,
    heart: 0,
    kiss: 0,
    done: 0,
    time: 0,
    steps: 0,
    again: 0,
    annual: 0,
    newyear: 0,
  }
}
function initial() {
  return {
    edition: 3,
    rev: 0,
    n: 0,
    bills: 0,
    pending: 0,
    people: [
      { name: '', face: '🐻' },
      { name: '', face: '🐰' },
    ],
    seen: [0, 0],
    stats: [stats(), stats()],
    reports: {},
    dates: [],
    wishes: [],
    library: [],
    shelf: [],
    since: '',
    phase: 'idle',
    chat: null,
  }
}
// Upgrade the two original placeholder names once; keep personal edits and game IDs.
function upgradeRoom(s) {
  if (s.edition >= 3) return false
  if (s.people[0].name === '赛赛' || (!s.edition || s.edition < 2) && s.people[0].name === '小熊') s.people[0].name = ''
  if (s.people[1].name === '濛濛' || (!s.edition || s.edition < 2) && s.people[1].name === '小兔') s.people[1].name = ''
  s.edition = 3
  s.rev++
  return true
}
function line(b, i) {
  const c = b[i]
  if (!c) return []
  for (const [dx, dy] of [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1],
  ]) {
    let a = [i]
    for (const sign of [-1, 1]) {
      let x = i % 15,
        y = Math.floor(i / 15)
      while (true) {
        x += dx * sign
        y += dy * sign
        if (x < 0 || x >= 15 || y < 0 || y >= 15 || b[y * 15 + x] !== c) break
        a.push(y * 15 + x)
      }
    }
    if (a.length >= 5) return a
  }
  return []
}
function frame(events, limit = events.length) {
  let b = Array(225).fill(0)
  for (const e of events.slice(0, limit))
    for (const [i, v] of e.delta || []) b[i] = v
  return b
}
function start(s, now) {
  const a = s.series
  if (s.g && s.g.w >= 0)
    s.stats[1 - s.g.w].rematch = (s.stats[1 - s.g.w].rematch || 0) + 1
  s.phase = 'play'
  s.endBy = null
  for (const t of s.stats) if (t.lost >= 5) t.again++
  s.g = {
    id: s.n + 1,
    black: a.black,
    turn: a.black,
    b: Array(225).fill(0),
    events: [],
    stack: [],
    used: [[], []],
    shield: [],
    ice: -1,
    last: -1,
    start: now,
    at: now,
    end: a.sec ? now + a.sec * 1000 : 0,
    request: null,
    spent: [0, 0],
    steps: [0, 0],
    log: [],
    line: [],
  }
}
function reduce(s, p, e, now = Date.now(), random = Math.random) {
  check(p === 0 || p === 1, '仅限绑定用户')
  const q = 1 - p,
    a = s.series,
    g = s.g,
    k = e.k,
    out = {},
    st = s.stats[p]
  const playing = s.phase === 'play'
  function finish(w, why) {
    s.n++
    s.phase = 'over'
    g.w = w
    g.why = why
    g.stop = now
    g.request = null
    if (w !== -1) a.score[w]++
    a.done = a.score.some((v) => v >= a.target)
    const day = date(now)
    for (const key of [day.slice(0, 4), day.slice(0, 7), 'today']) {
      if (!s.reports[key] || (key === 'today' && s.reports[key].day !== day))
        s.reports[key] = {
          day,
          n: 0,
          w: [0, 0],
          ms: 0,
          hearts: [0, 0],
          pet: [0, 0],
        }
      let r = s.reports[key]
      r.n++
      r.ms += now - g.start
      if (w >= 0) r.w[w]++
      for (const m of g.log) {
        if (m.text === '❤️') r.hearts[m.p]++
        if (m.text === '宠你一次') r.pet[m.p]++
      }
    }
    for (let i = 0; i < 2; i++) {
      let t = s.stats[i]
      t.n++
      t.time += g.spent[i]
      t.steps += g.steps[i]
      if (s.since.slice(5) === day.slice(5)) t.annual++
      if (day.endsWith('01-01')) t.newyear++
      t.run = w === i ? t.run + 1 : 0
      t.best = Math.max(t.best, t.run)
      t.lost = w === 1 - i ? t.lost + 1 : 0
      if (w === i) t.w++
      else if (w === -1) t.d++
      else t.l++
      if (why === '认输' && w === 1 - i) t.back++
    }
    if (a.done && a.bet) {
      s.pending++
      out.bill = {
        id: ++s.bills,
        game: s.n,
        text: a.bet,
        owner: 1 - w,
        status: '待兑现',
        day,
        note: '',
        photo: '',
      }
    }
    if (a.done && a.gift) {
      s.shelf.push({
        id: s.n,
        owner: w,
        title: gifts[Math.floor(random() * gifts.length)],
        status: '可用',
      })
    }
    out.game = JSON.parse(
      JSON.stringify({ ...g, series: a, day, title: '', star: false }),
    )
  }
  function log(text) {
    s.chat = { text, p, at: now }
    if (playing && g.log.length < 300) g.log.push(s.chat)
  }
  function undo(i) {
    let j = g.stack.map((v) => v.p).lastIndexOf(i)
    check(j >= 0, '没有可以撤销的落子')
    const d = []
    for (const m of g.stack.splice(j)) {
      g.b[m.i] = 0
      d.push([m.i, 0])
    }
    g.events.push({ type: '悔棋', p: i, delta: d })
    g.turn = i
    g.last = g.stack.length ? g.stack[g.stack.length - 1].i : -1
    g.ice = -1
    g.shield = g.shield.filter((x) => g.b[x])
    g.request = null
    clock()
  }
  function clock() {
    g.at = now
    g.end = a.sec ? now + a.sec * 1000 : 0
  }
  if (playing && g.end && now >= g.end) {
    finish(1 - g.turn, '超时')
    s.rev++
    return out
  }
  if (k === 'sync') return out
  check(e.rev === s.rev, '双方状态有变化，请再试一次')
  if (k === 'profile') {
    const u = s.people[p]
    u.name = str(e.name, 12)
    u.face = str(e.face, 8)
    if (e.pic !== undefined) u.pic = str(e.pic, 100)
    if (e.quick !== undefined) u.quick = str(e.quick, 200)
  } else if (k === 'since' || k === 'date') {
    const d = str(e.day, 10)
    check(
      /^\d{4}-\d\d-\d\d$/.test(d) &&
        Number.isFinite(Date.parse(d)) &&
        new Date(d).toISOString().slice(0, 10) === d,
      '日期无效',
    )
    if (k === 'since') {
      check(d <= date(now), '请选择过去或今天')
      s.since = d
    } else {
      check(s.dates.length < 40)
      s.dates.push({
        day: d,
        name: str(e.text),
        letter: String(e.letter || '').slice(0, 300),
      })
    }
  } else if (k === 'add' || k === 'remove' || k === 'toggle') {
    check(['library', 'wishes', 'dates'].includes(e.list))
    const l = s[e.list]
    if (k === 'add') {
      check(e.list !== 'dates' && l.length < 100)
      l.push({ name: str(e.text), on: false })
    } else {
      check(Number.isInteger(e.i) && l[e.i])
      if (k === 'remove') l.splice(e.i, 1)
      else l[e.i].on = !l[e.i].on
    }
  } else if (k === 'cover') {
    check(e.text === '' || (typeof e.text === 'string' && /^m[0-9a-f]{1,32}$/.test(e.text)), '图片标识无效')
    s.cover = e.text
  } else if (k === 'note') {
    check(typeof e.text === 'string' && e.text.length <= 100, '便签最多 100 字')
    s.people[p].note = e.text.trim()
  } else if (k === 'secret' || k === 'bg' || k === 'voice' || k === 'sticker') {
    s.people[p][k] = str(e.text, k === 'secret' ? 500 : 100)
  } else if (k === 'chat') {
    check(!s.chat || s.chat.p !== p || now - s.chat.at >= 1200, '稍等一下再发')
    log(str(e.text, 32))
    if (e.text === '❤️') st.heart++
    if (e.text === '😘') st.kiss++
  } else if (k === 'offer') {
    check(
      ['idle', 'over'].includes(s.phase) && (!a || a.done),
      '请先完成本次系列赛',
    )
    check(
      Number.isInteger(e.target) &&
        e.target >= 1 &&
        e.target <= 20 &&
        Number.isInteger(e.sec) &&
        e.sec >= 0 &&
        e.sec <= 600 &&
        [-1, 0, 1, 2].includes(e.first),
      '请检查胜场和时间',
    )
    let black =
      e.first === -1
        ? Math.floor(random() * 2)
        : e.first === 2
          ? g
            ? 1 - g.black
            : 0
          : e.first
    const pool = cards.filter((c) => e.sec || c !== '加时')
    const deck = []
    if (e.props)
      while (deck.length < 3)
        deck.push(pool.splice(Math.floor(random() * pool.length), 1)[0])
    s.series = {
      black,
      sec: e.sec,
      deck,
      score: [0, 0],
      target: e.target,
      bet: e.bet ? str(e.bet) : '',
      gift: !!e.gift,
      async: !e.sec && !!e.async,
      by: p,
      done: false,
    }
    s.phase = 'offer'
  } else if (k === 'accept') {
    check(s.phase === 'offer' && a.by !== p)
    start(s, now)
  } else if (k === 'cancel') {
    check(s.phase === 'offer' || s.phase === 'next')
    s.phase = s.phase === 'next' ? 'over' : 'idle'
    if (s.phase === 'idle') s.series = null
  } else if (k === 'endSeries') {
    check(s.phase === 'over' && !a.done)
    if (s.endBy === q && e.ok) a.done = true
    s.endBy = s.endBy == null ? p : null
  } else if (k === 'next') {
    check(s.endBy == null, '请先处理结束系列赛请求')
    check(a && !a.done)
    if (s.phase === 'over') {
      s.phase = 'next'
      a.by = p
    } else {
      check(s.phase === 'next' && a.by !== p)
      a.black = 1 - a.black
      start(s, now)
    }
  } else if (k === 'coupon') {
    const c = s.shelf.find((x) => x.id === e.id)
    check(c)
    if (c.status === '可用' && p === c.owner) c.status = '申请兑换'
    else {
      check(p !== c.owner && c.status === '申请兑换')
      c.status = e.ok ? '已兑换' : '可用'
    }
  } else if (k === 'bill') {
    const b = e.record
    check(
      b && b.id === e.id && ['待兑现', '待确认', '协商取消'].includes(b.status),
    )
    if (e.op === '用券') {
      const c = s.shelf.find(
        (c) =>
          c.id === e.coupon &&
          c.title === '免罚券' &&
          c.owner === p &&
          c.status === '可用',
      )
      check(c && b.status === '待兑现' && b.owner === p)
      c.status = '已兑换'
      b.status = '已免除'
    } else if (e.op === '免除') {
      check(b.owner !== p)
      b.status = '已免除'
    } else if (e.op === '提交') {
      check(b.owner === p && b.status === '待兑现')
      b.status = '待确认'
      b.note = String(e.note || '').slice(0, 100)
      b.photo = String(e.photo || '').slice(0, 100)
    } else if (e.op === '取消') {
      check(b.status === '待兑现')
      b.by = p
      b.status = '协商取消'
    } else if (b.status === '协商取消') {
      check(p !== b.by)
      b.status = e.ok ? '已取消' : '待兑现'
    } else {
      check(b.status === '待确认' && b.owner !== p)
      b.status = e.ok ? '已完成' : '待兑现'
      if (e.ok) s.stats[b.owner].done++
    }
    if (['已完成', '已取消', '已免除'].includes(b.status)) s.pending--
    out.bill = b
  } else {
    check(playing && e.game === g.id, '棋局已更新')
    if (k === 'withdraw') {
      check(g.request && g.request.p === p)
      g.request = null
    } else if (k === 'resign') finish(q, '认输')
    else if (k === 'request') {
      check(!g.request && ['悔棋', '求和'].includes(e.type))
      if (e.type === '悔棋') {
        check(
          g.stack.some((x) => x.p === p),
          '暂时无法悔棋',
        )
        st.ask++
      }
      g.request = { p, type: e.type }
    } else if (k === 'answer') {
      let r = g.request
      check(r && r.p !== p)
      g.request = null
      if (e.ok && r.type === '求和') finish(-1, '握手言和')
      else if (e.ok) {
        undo(q)
        st.yes++
        log('宠你一次')
      } else log('这次不行哦')
    } else {
      check(g.turn === p, '还没轮到你')
      check(!g.request, '请先处理请求')
      const i = e.i,
        j = e.j,
        b = g.b,
        c = g.black === p ? 1 : 2,
        valid = (x) => Number.isInteger(x) && x >= 0 && x < 225
      if (k === 'move') {
        check(valid(i) && !b[i] && g.ice !== i, '这里不能落子')
        g.spent[p] += now - g.at
        g.steps[p]++
        if (g.iceFor === p) g.ice = -1
        g.last = i
        b[i] = c
        g.stack.push({ p, i })
        g.events.push({ type: '落子', p, delta: [[i, c]] })
        g.line = line(b, i)
        g.turn = q
        clock()
        if (g.line.length) finish(p, '五子连珠')
        else if (!b.includes(0)) finish(-1, '满盘')
      } else {
        const t = e.type
        check(
          k === 'card' && a.deck.includes(t) && !g.used[p].includes(t),
          '道具不可用',
        )
        let delta = []
        if (t === '撒娇') undo(p)
        else if (t === '加时') g.end += 30000
        else if (t === '爱心') {
          log('❤️')
          st.heart++
        } else {
          check(valid(i) && !g.shield.includes(i), '请选择未受保护的位置')
          if (t === '保护') {
            check(b[i] === c, '请选择自己的棋子')
            g.shield.push(i)
          }
          if (t === '冰冻') {
            check(!b[i] && b.filter((v) => !v).length > 2, '请选择空位')
            g.ice = i
            g.iceFor = q
          }
          if (t === '炸弹') {
            check(b[i] === 3 - c, '请选择对方的棋子')
            delta = [[i, 0]]
          }
          if (t === '交换') {
            check(
              valid(j) && !g.shield.includes(j) && b[i] === c && b[j] === 3 - c,
              '依次点自己的棋子和对方棋子',
            )
            delta = [
              [i, 3 - c],
              [j, c],
            ]
          }
        }
        g.used[p].push(t)
        if (t !== '撒娇') g.events.push({ type: t, p, delta })
        if (delta.length) {
          g.stack = []
          g.last = -1
          for (const [x, v] of delta) b[x] = v
          const lines = delta.map(([x]) => line(b, x)).filter((x) => x.length)
          if (lines.length) {
            g.line = [].concat(...lines)
            finish(
              lines.length > 1 ? -1 : b[g.line[0]] === c ? p : q,
              '道具连珠',
            )
          }
        }
      }
    }
  }
  s.rev++
  return out
}
module.exports = { upgradeRoom, check, initial, reduce, date, frame, line, cards, gifts }
