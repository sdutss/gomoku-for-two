'use strict';
const C = require('./palette');
const { emblem } = require('./together-view');
const { envelope, mailState } = require('./letters-view');
const center = { align: 'center' };
const times = [['blitz', '10 秒'], ['classic', '30 秒'], ['timed45', '45 秒'], ['slow', '不限时']];

function seats(v, y, height) {
  const a = v.app, room = a.room, middle = v.w / 2;
  const art = v.art || {}, ctx = v.ctx;
  const tight = height < 200;
  const cy = y + height * .51;
  const table = Math.min(v.w * .46, height * .70);
  const portrait = Math.min(72, v.w * .17, height * .27);
  v.text('五子有你', middle, y + 22, tight ? 28 : 34, { ...center, title: true, weight: 640 });
  v.button('settings', '设置', v.w - 70, y, 60, C.hit, () => a.go('settings'), 'flat');
  if (art['celadon-table']) ctx.drawImage(art['celadon-table'], middle - table / 2, cy - table * .36, table, table * .82);
  else v.board(middle - table * .33, cy - table * .28, table * .66, {moves:[{i:112,color:1},{i:113,color:2}]});
  const names = a.names, owner = room.access === 'owner';
  const confirmed = room.access === 'bound';
  names.forEach((name, seat) => {
    const x = v.w * (seat ? .835 : .165);
    const vacant = seat === 1 && !confirmed && room.access !== 'waiting';
    const mine = seat === room.seat;
    if (vacant) {
      v.circle(x, cy, portrait / 2, 'rgba(255,255,248,.76)', C.line);
      if (owner && !room.applicant && !a.cloudError) {
        v.line(x - 7, cy, x + 7, cy, C.jade, 1.6);
        v.line(x, cy - 7, x, cy + 7, C.jade, 1.6);
        v.hit('seat-invite', x - 25, cy - 24, 50, 48, () => a.pairOwner());
      } else v.icon('pair', x, cy);
    } else {
      v.avatar(x, cy, name, seat, portrait);
      if (confirmed && !mine && !a.cloudError) {
        v.circle(x + portrait * .36, cy + portrait * .33, 5.5, a.isPartnerHere() ? C.jade : C.line, C.surface, 2);
      }
    }
    const label = vacant ? room.applicant ? '待核对' : '另一半' : mine && confirmed ? '（我）' + name : name;
    v.text(label, x, cy + portrait / 2 + 15, tight ? 13 : 15,
      { ...center, weight: 600, width: v.w * .31 });
  });
  const status = a.cloudError ? '连接中断，点此重连' : owner ? room.applicant ? '收到配对申请' :
    a.sharedPair ? '还未收到申请' : '尚未配对' : a.presenceText();
  v.text(status, middle, y + height - 10, C.type.detail, {
    ...center, color: a.cloudError ? C.alert : C.deepJade, width: v.w - 36,
  });
  if (a.cloudError) v.hit('home-refresh', middle - 100, y + height - 37, 200, C.hit, () => a.refresh());
}

function action(v, x, y, w) {
  const a = v.app, h = a.homeInfo(), room = a.room;
  const slow = a.busy && Date.now() - a.sentAt >= C.motion.slow;
  const progress = slow ? '正在核对…' : a.sending === 'accept' || a.sending === 'duetAccept' ? '正在入座…' : '正在同步…';
  if (h.ready) {
    v.text('约一盘五子棋', x, y + 15, 21, {title:true, weight:650});
    v.text('每手时限', x+w, y+15, C.type.detail, {align:'right',color:C.mute});
    v.segments('time-', times, a.preferredMode, x, y+34, w, id => {
      a.chosenMode = id;
      a.redraw();
    });
    v.button('home-一起下棋', a.busy ? slow ? progress : '正在发起邀约…' : a.cloudError ? '重新连接' : '一起下棋',
      x, y+86, w, 48, a.busy ? null : () => a.cloudError ? a.refresh() : a.invite(), 'primary');
    return;
  }
  const offer = room.offer;
  const waiting = h.invitation && !h.action && offer && offer.by === room.seat;
  const expired = offer && offer.expires && a.expiryText(offer.expires) === '已过期';
  const detail = [h.detail, offer && offer.expires && a.expiryText(offer.expires)].filter(Boolean).join(' · ');
  v.text(h.title, x, y+22, v.w < 355 ? 21 : 24, {title:true, weight:650, width:w-(h.more?49:0)});
  v.text(detail, x, y+56, v.w < 355 ? 13 : 14, {color:C.mute, width:w});
  if (h.more) v.button('invite-more','···', x+w-44, y, 44, 44, h.more,'flat');
  if (expired || (a.cloudError && (offer || room.applicant || room.nextRound || room.access === 'owner'))) {
    v.button('check-offer', expired ? '刷新邀约' : '重新连接', x, y+84, w, 48, () => a.refresh(), 'primary');
    return;
  }
  const secondary = waiting ? ['撤回邀约', () => a.act('cancel',{offer:offer.id})] : h.secondary;
  const width = secondary ? w * .63 : w;
  const id = waiting ? 'send-again' : h.invitation ? 'join-table' : 'home-' + h.label;
  const next = waiting ? () => a.together.shareOffer(offer) : h.action;
  v.button(id, a.busy ? progress : waiting ? '微信提醒 TA' : h.label, x, y+84, width, 48,
    a.busy ? null : next, next ? 'primary' : 'quiet');
  if (secondary) v.button(waiting ? 'withdraw-offer' : 'home-' + secondary[0], secondary[0],
    x+width+4, y+84, w-width-4, 48, a.busy ? null : secondary[1], 'flat');
}

function shortcuts(v, x, y, w) {
  const a = v.app, mail = a.letters.homeMail, box = a.room.mail;
  const half = w / 2;
  function link(id, left, title, sub, draw, open) {
    v.press(id,left,y,half,64,()=>{
      if (a.pressed === id) v.rect(left,y,half,64,C.tint,10);
      draw(left+22, y+31);
      v.text(title,left+46,y+21,18,{title:true,weight:650,width:half-49});
      v.text(sub,left+46,y+45,12,{color:C.mute,width:half-49});
    });
    v.hit(id,left,y,half,64,open);
  }
  v.line(x,y-3,x+w,y-3);
  link('open-plays', x, '一起玩', '五种新下法', (cx,cy)=>emblem(v,'join',cx,cy,.98), ()=>a.together.showHub());
  const summary = box ? mailState(a.letters,box,false).split(' · ')[0] : '给 TA 留一手';
  link(mail ? 'home-mail' : 'home-inbox', x+half, mail ? '看信' : '信箱', summary, (cx,cy)=>{
    envelope(v,cx,cy,16,0);
    if (mail) v.circle(cx+14,cy-11,4.5,C.alert,C.surface,1.2);
  }, ()=>mail ? a.letters.open(mail,true) : a.letters.box(false,'home'));
  v.line(x,y+66,x+w,y+66);
  const local = a.storage.local, left = local && a.remaining(local,true);
  const label = !local ? '同屏对弈' : left == null ? '接着下同屏' : '同屏 · 余 '+left+' 秒';
  v.button('resume-local', label, x, y+68, half, 46, ()=> local ? a.startLocal(local.mode) : a.startMenu(), 'flat');
  v.button('computer','人机练习',x+half,y+68,half,46,()=>a.go('computer'),'flat');
}

function home(v) {
  const x = v.w < 355 ? 16 : 24, w = v.w-2*x;
  const bottom = v.bottom - 56, available = bottom - v.top;
  const gap = Math.max(9, Math.min(50, (available-416)*.18+9));
  const height = Math.max(148, available - 252 - gap*2);
  const top = v.top + height + gap;
  const links = top + 136 + gap;
  const lake = v.art && v.art.lakeside;
  if (lake) {
    const end = v.top + height;
    const ctx = v.ctx;
    ctx.drawImage(lake, 0, 0, v.w, end);
    const wash = ctx.createLinearGradient(0,0,0,end);
    wash.addColorStop(0,'rgba(246,246,239,.24)');
    wash.addColorStop(.62,'rgba(246,246,239,.04)');
    wash.addColorStop(1,C.paper);
    ctx.fillStyle = wash;
    ctx.fillRect(0,0,v.w,end);
  }
  v.scroll('home',v.top,bottom,links+114,()=>{
    seats(v,v.top,height);
    action(v,x,top,w);
    shortcuts(v,x,links,w);
  });
  v.tabs('home');
}
module.exports = { home };
