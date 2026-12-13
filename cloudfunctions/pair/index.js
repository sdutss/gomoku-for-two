const cloud = require('wx-server-sdk')
const { initial, check, reduce, upgradeRoom } = require('./engine')
const crypto = require('crypto')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const token = () => crypto.randomBytes(16).toString('hex')
const encode = (v) => ({ data: { payload: JSON.stringify(v) } })
const decode = (doc) => JSON.parse(doc.data.payload)
const unconfirmed = () => ({ code: 'ROOM_UNCONFIRMED', error: '暂未收到棋室确认，请刷新查看' })
exports.main = async (event) => {
  try {
    const uid = cloud.getWXContext().OPENID,
      owner = process.env.OWNER_OPENID
    if (event.version === 4) {
      const room = require('./room-v4')
      try {
        const reply = await room.dispatch(db, uid, event)
        if (reply && typeof reply === 'object') return reply
      } catch (err) {
        // Only validation messages authored for players should reach a phone.
        if (err && err.code === 'ROOM_RULE') return { error: err.message }
      }
      return (await room.recover(db, uid, event)) || unconfirmed()
    }
    check(uid, '请从微信打开')
    if (event.k === 'who') return { self: uid }
    check(owner, '请设置云函数 OWNER_OPENID')
    const result = await db.runTransaction(async (tx) => {
      const doc = (id) => tx.collection('duo').doc(id)
      const root = doc('home'),
        raw = (await root.get()).data
      const r = raw.payload
        ? JSON.parse(raw.payload)
        : { guest: '', s: initial() }
      if (r.owner && r.owner !== owner) throw Error('房间所有者配置不一致')
      r.owner = owner
      const now = Date.now(),
        p = uid === owner ? 0 : r.guest === uid ? 1 : -1
      const e = { ...event }
      delete e.record
      if (p < 0) {
        if (e.k === 'sync' && r.apply && r.apply.uid === uid && r.exp > now)
          return { waiting: true, pin: r.apply.pin }
        if (
          !r.guest &&
          e.k === 'join' &&
          r.code &&
          e.code === r.code &&
          r.exp > now
        ) {
          check(!r.apply || r.apply.uid === uid, '已有申请，请联系邀请人')
          r.apply = {
            uid,
            name: String(e.name || '小伙伴').slice(0, 12),
            pin: r.apply ? r.apply.pin : token().slice(0, 6),
          }
          await root.set(encode(r))
          return { waiting: true, pin: r.apply.pin }
        }
        return { locked: true }
      }
      if (e.k === 'join') e.k = 'sync'
      const s = r.s
      const upgraded = upgradeRoom(s)
      if (e.k === 'invite') {
        check(!p && !r.guest)
        r.code = token()
        r.exp = now + 1800000
        r.apply = null
      } else if (e.k === 'approve') {
        check(!p && !r.guest && r.apply && r.apply.pin === e.pin && r.exp > now)
        if (e.ok) {
          r.guest = r.apply.uid
          s.people[1].name = r.apply.name
        }
        r.apply = null
        r.code = ''
        s.rev++
      } else if (['game', 'bill', 'title'].includes(e.k)) {
        check(
          Number.isSafeInteger(e.id) &&
            e.id > 0 &&
            e.id <= (e.k === 'bill' ? s.bills : s.n),
        )
        const ref = doc((e.k === 'bill' ? 'b' : 'g') + e.id)
        e.record = decode(await ref.get())
        if (e.k === 'game' || e.op === 'read') return { record: e.record }
        if (e.k === 'title') {
          e.record.title = String(e.text || '').slice(0, 40)
          e.record.star = !!e.star
          await ref.set(encode(e.record))
          return { record: e.record }
        }
      } else if (e.k === 'upload') {
        check(
          typeof e.data === 'string' &&
            e.data.length < 300000 &&
            /^[A-Za-z0-9+/=]+$/.test(e.data),
          '文件过大，请换小图或短录音',
        )
        const id = 'm' + token()
        await doc(id).set({ data: { body: e.data } })
        return { id }
      } else if (e.k === 'media') {
        check(/^m[a-f0-9]{32}$/.test(e.id))
        return { data: (await doc(e.id).get()).data.body }
      }
      if (e.k === 'subscribe') {
        check(process.env.TEMPLATE_ID, '未配置订阅模板')
        r.remind = r.remind || [false, false]
        r.remind[p] = true
      }
      const heartbeat = now - s.seen[p] > 18000
      if (heartbeat) s.seen[p] = now
      const before = s.rev
      if (!['invite', 'approve', 'subscribe'].includes(e.k)) {
        check(
          r.guest ||
            [
              'sync',
              'profile',
              'since',
              'secret',
              'note',
              'cover',
              'voice',
              'bg',
              'date',
              'sticker',
            ].includes(e.k),
          '请先绑定另一半',
        )
        const out = reduce(s, p, e, now)
        if (out.game) await doc('g' + out.game.id).set(encode(out.game))
        if (out.bill) await doc('b' + out.bill.id).set(encode(out.bill))
      }
      let notify = ''
      if (
        e.k === 'move' &&
        s.phase === 'play' &&
        s.series.async &&
        r.remind &&
        r.remind[1 - p] &&
        process.env.TEMPLATE_ID
      ) {
        notify = p ? owner : r.guest
        r.remind[1 - p] = false
      }
      if (upgraded || heartbeat || s.rev !== before || e.k !== 'sync')
        await root.set(encode(r))
      const meta = {
        p,
        now,
        bound: !!r.guest,
        code: !p && r.exp > now ? r.code || '' : '',
        apply:
          !p && r.apply && r.exp > now
            ? { name: r.apply.name, pin: r.apply.pin }
            : null,
        seen: s.seen,
      }
      return {
        ...meta,
        notify,
        s: e.k === 'sync' && e.rev === s.rev ? null : s,
      }
    })
    const to = result.notify
    delete result.notify
    if (to) {
      try {
        const data = JSON.parse(process.env.TEMPLATE_DATA || '{}')
        const response = await cloud.openapi.subscribeMessage.send({
          touser: to,
          templateId: process.env.TEMPLATE_ID,
          page: 'pages/main/index',
          data,
        })
        if (response.errCode) result.warning = '落子成功，订阅提醒未送达'
      } catch (_) {
        result.warning = '落子成功，订阅提醒未送达'
      }
    }
    return result
  } catch (err) {
    if (event && event.version === 4) return unconfirmed()
    return { error: (err && err.message) || '请求失败' }
  }
}
