'use strict';
const { motion } = require('./palette');
const rules = require('./rules');
const Play = require('./together-rules');

// Buttons may be rebuilt between finger down and up. Bind to the thing
// being acted on, not just a label, a screen coordinate or a heartbeat.
function targetKey(app, id) {
  if (app.menu) return app.menu;
  const r = app.room;
  const { offer, game, duet, nextRound, pairing, applicant } = r;
  if (id === 'mail-current' || id === 'home-mail') {
    const mail = id === 'mail-current' ? app.letters.current : r.mail;
    return mail && [mail.id, mail.change].join('/');
  }
  if (app.page === 'letter') {
    const g = app.letters.g;
    return g && [g.id, g.seq, g.change, app.letters.cover].join('/');
  }
  if (app.page === 'duet' && !app.together.remote && !id.startsWith('return-')) return app.together.session;
  if (app.page === 'game') {
    if (id === 'game-offer') return offer && offer.id;
    if (id === 'draw-pending') return game && [game.id, game.draw, game.moves.length].join('/');
    return id;
  }
  if (id.startsWith('tab-') || id === 'back' || id === 'settings') return id;
  if (!['home', 'pair', 'duet', 'result', 'plays', 'playDetail', 'replay'].includes(app.page)) return id;
  if (app.page === 'playDetail' && id !== 'begin-play') return id;
  if (app.page === 'plays' && id !== 'play-pair') return id;
  return JSON.stringify([r.roomId, r.access, app.entry.pair, pairing && pairing.code, r.pin,
    applicant && applicant.pin, offer && offer.id, game && game.id,
    duet && duet.id, duet && duet.seq, duet && duet.ready, nextRound && nextRound.after,
    nextRound && nextRound.ready, !!app.cloudError]);
}

function bindInput(app) {
  app.wx.onTouchStart(touchStart);
  app.wx.onTouchMove(touchMove);
  app.wx.onTouchEnd(touchEnd);
  app.wx.onTouchCancel(cancelTouch);
  return cancelTouch;

  function touchStart(event) {
    if (!event.touches || event.touches.length !== 1) { cancelTouch(); return; }
    const point = app.view.point(event.touches[0]);
    const button = app.view.buttonAt(point);
    const scroll = app.view.scrollView;
    app.touch = {
      point, button, target: button && targetKey(app, button.id), scroll,
      offset: scroll ? app.scroll[scroll.name] || 0 : 0, moved: false,
    };
    if (button && ['replay-track','memory-track'].includes(button.id)) {
      app.touch.track = button;
      app.pauseReplay();
      seekAt(point.x, button);
      app.redraw();
      return;
    }
    const cell = !button && app.view.boardPoint(point);
    if (!button && app.page === 'letter' && app.letters.g && cell >= 0) {
      app.touch.mail = { id: app.letters.g.id, seq: app.letters.g.seq, cell };
      return;
    }
    if (!button && app.page === 'replay' && app.record && rules.valid(cell)) {
      const index = app.record.moves.findIndex(move => move.i === cell);
      if (index >= 0 && index < app.ply) app.touch.replay = { id: app.record.id, cell, ply: index + 1 };
      return;
    }
    if (!button && app.page === 'duet' && cell >= 0) {
      const play = app.together;
      const g = play.session;
      if (!g || !play.canPick()) { app.touch = null; return; }
      app.touch.duet = g.id;
      app.touch.seq = g.seq;
      app.touch.startCell = cell;
      app.touch.confirm = !Play.needsPair(g.position) && play.selection[0] === cell;
      if (!Play.needsPair(g.position)) play.select(cell);
    } else if (!button && rules.valid(cell) && app.page === 'game') {
      const game = app.currentGame();
      app.touch.board = game.id;
      app.touch.ply = game.moves.length;
      app.touch.confirm = app.selection === cell && app.mayPlace(game);
      app.touch.startCell = cell;
      app.touch.hover = cell;
      app.tapBoard(cell, false);
      const started = app.touch;
      clearTimeout(app.loupeTimer);
      app.loupeTimer = setTimeout(() => {
        if (app.visible && app.touch === started && !started.moved && !app.menu) {
          started.magnify = true;
          app.redraw();
        }
      }, motion.loupe);
    }
    app.pressed = button && button.id;
    app.redraw();
  }

  function seekAt(x, track) {
    const memory = track.id === 'memory-track';
    const count = memory ? app.together.memory.frames.length : app.record.moves.length;
    const ply = Math.max(0, Math.min(count, Math.round((x - track.x) / track.w * count)));
    if (memory) {
      if (ply === app.together.index) return;
      app.together.index = ply;
      app.redraw();
    } else if (app.ply !== ply) app.setPly(ply);
  }

  function touchMove(event) {
    const touches = event.touches && event.touches.length ? event.touches : event.changedTouches;
    if (!app.touch || !touches || touches.length !== 1) { cancelTouch(); return; }
    const point = app.view.point(touches[0]);
    const touch = app.touch;
    if (touch.track) { seekAt(point.x, touch.track); return; }
    const deltaY = point.y - touch.point.y;
    if (Math.hypot(point.x - touch.point.x, deltaY) < 9 && !touch.moved) return;
    const moving = touch.moved;
    touch.moved = true;
    if (!moving && touch.button && /^bridge-\d+$/.test(touch.button.id)) {
      touch.levelDrag = Math.abs(point.x - touch.point.x) > Math.abs(deltaY) * 1.5;
    }
    if (touch.levelDrag) {
      const hit = app.view.buttonAt(point);
      const id = hit && /^bridge-\d+$/.test(hit.id) ? hit.id : null;
      if (id !== app.pressed) { app.pressed = id; app.redraw(); }
      return;
    }
    if (touch.duet) {
      const play = app.together, g = play.session;
      if (g && touch.duet === g.id && touch.seq === g.seq && !Play.needsPair(g.position)) {
        const cell = app.view.boardPoint(point);
        if (cell === touch.hover) return;
        touch.hover = cell;
        play.select(cell, true);
      }
      return;
    }
    if (touch.board) {
      const cell = app.view.boardPoint(point);
      if (moving && touch.hover === cell) return;
      touch.hover = cell;
      app.tapBoard(touch.hover, false);
      app.redraw();
      return;
    }
    app.pressed = null;
    if (touch.scroll && touch.point.y >= touch.scroll.top && touch.point.y <= touch.scroll.bottom) {
      app.scroll[touch.scroll.name] = Math.max(0, Math.min(touch.scroll.max, touch.offset - deltaY));
    }
    app.redraw();
  }

  function touchEnd(event) {
    clearTimeout(app.loupeTimer);
    const started = app.touch;
    const ended = event.changedTouches && event.changedTouches[0];
    app.touch = null;
    app.pressed = null;
    if (started && ended && started.mail && app.page === 'letter' && !app.menu) {
      const m = app.letters.g, origin = started.mail;
      const cell = app.view.boardPoint(app.view.point(ended));
      if (!started.moved && m && m.id === origin.id && m.seq === origin.seq && cell === origin.cell) app.letters.choose(cell);
      return;
    }
    if (started && ended && started.replay && app.page === 'replay' && !app.menu) {
      const target = started.replay, point = app.view.point(ended);
      if (!started.moved && app.record && target.id === app.record.id && app.view.boardPoint(point) === target.cell) {
        app.pauseReplay();
        app.setPly(target.ply);
      }
      return;
    }
    if (started && ended && started.track) {
      seekAt(app.view.point(ended).x, started.track);
      app.redraw();
      return;
    }
    if (started && ended && started.levelDrag) {
      const hit = app.view.buttonAt(app.view.point(ended));
      if (!app.menu && hit && /^bridge-\d+$/.test(hit.id)) hit.action();
      else app.redraw();
      return;
    }
    if (started && ended && started.scroll && started.point.y >= started.scroll.top && started.point.y <= started.scroll.bottom) {
      const dy = app.view.point(ended).y - started.point.y;
      if (Math.abs(dy) >= 9 || started.moved) {
        app.scroll[started.scroll.name] = Math.max(0, Math.min(started.scroll.max, started.offset - dy));
        app.redraw();
        return;
      }
    }
    if (started && started.duet && ended && app.page === 'duet' && !app.menu) {
      const play = app.together, g = play.session;
      if (!g || started.duet !== g.id || started.seq !== g.seq || !play.canPick()) return;
      const i = app.view.boardPoint(app.view.point(ended));
      if (started.confirm && !started.moved && started.startCell === i && play.selection[0] === i) return play.commit();
      if (!started.moved || !Play.needsPair(g.position)) play.select(i, started.moved);
      return;
    }
    if (started && started.board && ended && app.currentGame() && app.currentGame().id === started.board && !app.menu) {
      const i = app.view.boardPoint(app.view.point(ended));
      app.tapBoard(i, app.currentGame().moves.length === started.ply &&
        started.confirm && !started.magnify && !started.moved && i === started.startCell);
      app.redraw();
      return;
    }
    if (!started || !ended || started.moved) { app.redraw(); return; }
    const point = app.view.point(ended);
    if (Math.hypot(point.x - started.point.x, point.y - started.point.y) > 12) { app.redraw(); return; }
    const button = app.view.buttonAt(point);
    if (button && started.button && started.button.id === button.id) {
      if (started.target === targetKey(app, button.id)) button.action();
      else app.toast('状态已更新，请再看一眼');
    }
    app.redraw();
  }

  function cancelTouch() {
    clearTimeout(app.loupeTimer);
    app.touch = null;
    app.pressed = null;
    app.redraw();
  }
}
module.exports = { bindInput };
