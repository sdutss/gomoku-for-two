'use strict';
const Letters = require('./letter-rules');
const { requireRule: check } = require('./room-rules');

// The active letter is independent of invitations and real-time games.
// Only status and turn metadata are sent on routine heartbeats.
async function handle(room, seat, event, now, store) {
  const { action, id } = event;
  const current = room.mail;
  const archive = room.mailHistory || [];
  if (action === 'letterList') return { items: archive };
  if (action === 'letterOpen') {
    check(
      typeof id === 'string' && ((current && current.id === id) || archive.some((item) => item.id === id)),
      '这封信已收起'
    );
    const letter = await store.read(id);
    check(letter && letter.id === id, '没有找到这封信');
    return { letter: Letters.visible(letter) };
  }
  let g;
  if (action === 'letterStart') {
    check(!current || current.ended, '有封信还在等你们，一起读完再写吧');
    const item = Letters.info(event.kind);
    check(item, '请选择来信玩法');
    const record = item.fromRecord
      ? event.example === true
        ? Letters.example()
        : await store.record(event.record)
      : null;
    g = Letters.create(store.key(), event.kind, seat, record, now);
    if (!record) g = Letters.advance(g, seat, { ...event, seq: 0 }, now);
  } else {
    check(current && current.id === id && !current.ended, '这封信已更新，请回信箱看看');
    if (action === 'letterClose') {
      check(current.change === event.change, '来信已更新，请重新确认');
      await store.write(id, null);
      room.mail = null;
      return;
    }
    check(action === 'letterSend', '请回到信箱重试');
    const old = await store.read(id);
    check(old && old.id === id, '来信已更新，请回信箱看看');
    g = Letters.advance(old, seat, event, now);
  }
  room.mail = Letters.summary(g);
  if (g.ended) {
    room.mailHistory = [room.mail, ...archive].slice(0, 24);
    for (const item of archive.slice(23)) await store.write(item.id, null);
  }
  await store.write(g.id, g);
}
module.exports = { handle };
