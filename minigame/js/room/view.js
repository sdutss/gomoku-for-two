const { SIZE, modes, modeFor } = require('./rules');
const { levels, levelFor } = require('./computer');
const togetherUI = require('./together-view');
const palette = require('./palette');
const letterUI = require('./letters-view');
const pointLabel = i => String.fromCharCode(65 + i % SIZE) + (Math.floor(i / SIZE) + 1);
const localLabel = { local: '同屏', remote: '双手机', practice: '练习' };
const fontFallback = '"PingFang SC","Microsoft YaHei",sans-serif';
const clamp = (number, min, max) => Math.max(min, Math.min(max, number));

class CanvasView {
  constructor(wx) {
    this.wx = wx;
    this.canvas = wx.createCanvas();
    this.ctx = this.canvas.getContext('2d');
    if (wx.loadFont) {
      try { this.titleFont = wx.loadFont('images/title.ttf'); } catch (_) { this.titleFont = ''; }
    }
    this.fitted = new Map();
    this.resize();
    this.portraits = [];
    if (wx.createImage) {
      ['images/bear.jpg', 'images/rabbit.jpg'].forEach((src, seat) => {
        const image = wx.createImage();
        image.onload = () => {
          this.portraits[seat] = image;
          if (this.app) this.app.redraw();
        };
        image.src = src;
      });
      this.art = {};
      for (const key of ['plum', 'vase', 'celadon-table', 'lakeside']) {
        const image = wx.createImage();
        image.onload = () => {
          this.art[key] = image;
          if (this.app) this.app.redraw();
        };
        image.src = 'images/' + key + (key === 'lakeside' ? '.jpg' : '.png');
      }
    }
  }

  resize() {
    const info = this.wx.getWindowInfo ? this.wx.getWindowInfo() : this.wx.getSystemInfoSync();
    this.width = info.windowWidth || info.screenWidth;
    this.height = info.windowHeight || info.screenHeight;
    this.ratio = Math.min(info.pixelRatio || 1, 3);
    this.w = Math.min(this.width, 480);
    this.left = (this.width - this.w) / 2;
    const safe = info.safeArea || { top: 20, bottom: this.height - 12 };
    const menu = this.wx.getMenuButtonBoundingClientRect && this.wx.getMenuButtonBoundingClientRect();
    this.top = Math.max(safe.top + 32, menu && menu.bottom ? menu.bottom + 13 : 52);
    this.bottom = Math.min(this.height - 9, safe.bottom || this.height);
    this.canvas.width = Math.round(this.width * this.ratio);
    this.canvas.height = Math.round(this.height * this.ratio);
  }

  point(touch) {
    const x = touch.clientX == null ? touch.x : touch.clientX;
    const y = touch.clientY == null ? touch.y : touch.clientY;
    return { x: x - this.left, y };
  }

  buttonAt(point) {
    for (let n = this.buttons.length - 1; n >= 0; n--) {
      const b = this.buttons[n];
      if (point.x >= b.x && point.x <= b.x + b.w && point.y >= b.y && point.y <= b.y + b.h) return b;
    }
  }

  boardPoint(point) {
    if (!this.grid) return -1;
    const { x, y, step, count } = this.grid;
    const col = Math.round((point.x - x) / step);
    const row = Math.round((point.y - y) / step);
    return col >= 0 && col < count && row >= 0 && row < count ? row * count + col : -1;
  }

  text(value, x, y, size = 14, options = {}) {
    const ctx = this.ctx;
    const title = this.titleFont && !/["\n]/.test(this.titleFont) ? '"' + this.titleFont + '",' : '';
    const family = options.title ? title + '"Songti SC","Noto Serif SC",serif' : fontFallback;
    ctx.font = (options.weight || 400) + ' ' + size + 'px ' + family;
    ctx.fillStyle = options.color || palette.ink;
    ctx.textAlign = options.align || 'left';
    ctx.textBaseline = 'middle';
    const string = String(value == null ? '' : value);
    if (!options.width) return ctx.fillText(string, x, y);
    const key = ctx.font + '/' + options.width + '/' + string;
    let fitted = this.fitted.get(key);
    if (fitted === undefined) {
      fitted = string;
      if (ctx.measureText(string).width > options.width) {
        const chars = Array.from(string);
        let lo = 0, hi = chars.length;
        while (lo < hi) {
          const n = Math.ceil((lo + hi) / 2);
          if (ctx.measureText(chars.slice(0, n).join('') + '…').width <= options.width) lo = n;
          else hi = n - 1;
        }
        fitted = chars.slice(0, lo).join('') + '…';
      }
      if (this.fitted.size >= 320) this.fitted.clear();
      this.fitted.set(key, fitted);
    }
    ctx.fillText(fitted, x, y);
  }

  rect(x, y, w, h, fill, radius = 0, stroke = null) {
    const ctx = this.ctx;
    const corner = Math.min(radius, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + corner, y);
    ctx.arcTo(x + w, y, x + w, y + h, corner);
    ctx.arcTo(x + w, y + h, x, y + h, corner);
    ctx.arcTo(x, y + h, x, y, corner);
    ctx.arcTo(x, y, x + w, y, corner);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.lineWidth = 1; ctx.strokeStyle = stroke; ctx.stroke(); }
  }

  circle(x, y, radius, fill, stroke = null, width = 1) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, 2 * Math.PI);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
  }

  line(x, y, x2, y2, color = palette.line, width = 1) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x2, y2);
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }

  hit(id, x, y, w, h, action) {
    const top = Math.max(this.clipTop, y + this.offset);
    const bottom = Math.min(this.clipBottom, y + this.offset + h);
    if (action && bottom > top) this.buttons.push({ id, x, y: top, w, h: bottom - top, action });
  }

  press(id, x, y, w, h, draw) {
    const ctx = this.ctx;
    ctx.save();
    if (this.app.pressed === id) {
      ctx.translate(x + w / 2, y + h / 2);
      ctx.scale(.975, .975);
      ctx.translate(-x - w / 2, -y - h / 2);
    }
    draw();
    ctx.restore();
  }

  icon(name, x, y, color = palette.jade, scale = 1) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 1.55;
    ctx.strokeStyle = color;
    ctx.beginPath();
    if (name === 'back' || name === 'next') {
      const side = name === 'back' ? 1 : -1;
      ctx.moveTo(2.5 * side, -4.5); ctx.lineTo(-2 * side, 0); ctx.lineTo(2.5 * side, 4.5);
    } else if (name === 'computer') {
      ctx.moveTo(-3.5, -6);
      ctx.arcTo(6, -6, 6, 6, 2.5); ctx.arcTo(6, 6, -6, 6, 2.5);
      ctx.arcTo(-6, 6, -6, -6, 2.5); ctx.arcTo(-6, -6, 6, -6, 2.5);
      ctx.closePath();
      for (const n of [-3, 3]) {
        ctx.moveTo(n, -9); ctx.lineTo(n, -6);
        ctx.moveTo(n, 6); ctx.lineTo(n, 9);
        ctx.moveTo(-9, n); ctx.lineTo(-6, n);
        ctx.moveTo(6, n); ctx.lineTo(9, n);
      }
      ctx.moveTo(-2, 0); ctx.lineTo(2, 0);
    } else if (name === 'book') {
      ctx.moveTo(-7, -6); ctx.lineTo(-2.5, -6); ctx.quadraticCurveTo(0, -6, 0, -3.5);
      ctx.quadraticCurveTo(0, -6, 2.5, -6); ctx.lineTo(7, -6); ctx.lineTo(7, 5);
      ctx.lineTo(2.5, 5); ctx.quadraticCurveTo(.6, 5, 0, 7);
      ctx.quadraticCurveTo(-.6, 5, -2.5, 5); ctx.lineTo(-7, 5); ctx.closePath();
      ctx.moveTo(0, -3.5); ctx.lineTo(0, 6);
    } else if (name === 'heart') {
      ctx.moveTo(0, 6);
      ctx.bezierCurveTo(-2, 4.2, -7.2, 1.1, -7.2, -2.7);
      ctx.bezierCurveTo(-7.2, -6.5, -2.7, -7.5, 0, -4.3);
      ctx.bezierCurveTo(2.7, -7.5, 7.2, -6.5, 7.2, -2.7);
      ctx.bezierCurveTo(7.2, 1.1, 2, 4.2, 0, 6);
    } else if (name === 'check') {
      ctx.moveTo(-5, 0); ctx.lineTo(-1.5, 3.5); ctx.lineTo(5, -4);
    } else if (name === 'play') {
      ctx.moveTo(-3.5, -5); ctx.lineTo(5, 0); ctx.lineTo(-3.5, 5); ctx.closePath();
    }
    ctx.stroke();
    if (name === 'pair') {
      this.circle(-3.5, -1.5, 4.4, null, color, 1.4);
      this.circle(3.5, 1.5, 4.4, palette.paper, color, 1.4);
    }
    ctx.restore();
  }

  button(id, label, x, y, w, h, action, kind = 'quiet', icon = '') {
    const pressed = this.app.pressed === id && !!action;
    const fill = kind === 'primary' ? (pressed ? palette.pressed : palette.jade)
      : kind === 'flat' ? (pressed ? palette.tint : null) : pressed ? palette.tint : palette.surface;
    const color = kind === 'primary' ? palette.ivory : palette.ink;
    this.press(id, x, y, w, h, () => {
      if (!action) this.ctx.globalAlpha = .7;
      if (fill) this.rect(x, y, w, h, fill, palette.radius.control, kind === 'quiet' ? palette.line : null);
      const shift = icon === 'back' ? -8 : icon ? 9 : 0;
      const usable = w - (icon ? 38 : 14);
      const fontSize = clamp(Math.floor(usable / Math.max(1,Array.from(label).length)), 12, kind === 'primary' ? palette.type.action : palette.type.body);
      this.text(label, x + w / 2 - shift, y + h / 2, fontSize,
        { align: 'center', weight: 620, color, width: usable });
      if (icon) this.icon(icon, icon === 'back' ? x + 15 : x + w - 20, y + h / 2, color);
    });
    this.hit(id, x, y, w, h, action);
  }

  choice(id, label, x, y, w, selected, action) {
    const fill = selected ? palette.jade : this.app.pressed === id ? palette.tint : palette.surface;
    this.rect(x, y + 2, w, 40, fill, 9, selected ? '#b09151' : palette.line);
    this.text(label, x + w / 2 - (selected ? 6 : 0), y + 22, 13,
      { align: 'center', color: selected ? palette.ivory : palette.ink, weight: 600, width: w - (selected ? 20 : 8) });
    if (selected) this.icon('check', x + w - 10, y + 22, palette.ivory, .68);
    this.hit(id, x, y, w, 44, action);
  }

  stone(x, y, r, color, opacity = 1) {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha *= opacity;
    const shading = ctx.createRadialGradient(x - r * .38, y - r * .5, r * .07, x, y, r);
    if (color === 1) {
      shading.addColorStop(0, '#535851');
      shading.addColorStop(.58, '#252b26');
      shading.addColorStop(1, '#141b16');
    } else {
      shading.addColorStop(0, '#ffffff');
      shading.addColorStop(.68, '#f5f6ee');
      shading.addColorStop(1, '#d2d8ca');
    }
    ctx.shadowColor = 'rgba(42,19,36,.33)';
    ctx.shadowBlur = Math.max(1, r * .38);
    ctx.shadowOffsetY = r * .15;
    this.circle(x, y, r, shading, color === 2 ? 'rgba(80,41,45,.28)' : null, .6);
    ctx.restore();
  }

  board(x, y, size, config = {}) {
    const ctx = this.ctx;
    const radius = size < 140 ? 8 : palette.radius.board;
    const small = config.count === 9;
    const count = small ? 9 : SIZE;
    const padding = small ? size * .096 : config.playing || config.interactive ? Math.max(10, size / 30) : size * (size < 140 ? .083 : .066);
    const startX = x + padding;
    const startY = y + padding;
    const step = (size - padding * 2) / (count - 1);
    if (config.interactive) this.grid = { x: startX, y: startY, step, count };
    ctx.save();
    const stone = ctx.createLinearGradient(x, y, x + size, y + size);
    stone.addColorStop(0, '#f7f5e5');
    stone.addColorStop(.46, '#e2e8d7');
    stone.addColorStop(1, '#c3d4c3');
    ctx.shadowColor = 'rgba(46,64,48,.21)';
    ctx.shadowBlur = size < 140 ? 3 : 7;
    ctx.shadowOffsetY = size < 140 ? 1 : 3;
    this.rect(x, y, size, size, stone, radius);
    ctx.shadowColor = 'transparent';
    ctx.clip();
    const edge = step * (count - 1);
    for (let i = 0; i < count; i++) {
      const offset = i * step;
      const color = i === 0 || i === count - 1 ? '#697e70' : 'rgba(83,105,89,.7)';
      this.line(startX, startY + offset, startX + edge, startY + offset, color, size < 140 ? .43 : .72);
      this.line(startX + offset, startY, startX + offset, startY + edge, color, size < 140 ? .43 : .72);
    }
    const stars = small ? [[2, 2], [6, 2], [4, 4], [2, 6], [6, 6]] : [[3, 3], [11, 3], [7, 7], [3, 11], [11, 11]];
    for (const [sx, sy] of stars) {
      this.circle(startX + sx * step, startY + sy * step, Math.max(1, size * .0055), '#4b6556');
    }
    if (small) {
      togetherUI.stones(this, startX, startY, step, config, size);
      ctx.restore();
      return;
    }
    if (config.preview) {
      const px = startX + config.preview.i % SIZE * step;
      const py = startY + Math.floor(config.preview.i / SIZE) * step;
      this.line(startX, py, startX + edge, py, 'rgba(46,96,72,.5)', 1.4);
      this.line(px, startY, px, startY + edge, 'rgba(46,96,72,.5)', 1.4);
    }
    const dots = config.moves || [];
    const last = config.last == null ? dots.length - 1 : config.last;
    const stones = new Map(dots.map((move, index) => [move.i, { ...move, index }]));
    for (const move of stones.values()) {
      const px = startX + move.i % SIZE * step;
      const py = startY + Math.floor(move.i / SIZE) * step;
      const pending = config.pending && move.index === last;
      const pop = move.index === last && config.playing && !pending ? this.app.stonePulse || 0 : 0;
      this.stone(px, py, step * (.45 + .07 * pop), move.color, pending ? .68 : 1);
      if (pending) {
        this.circle(px, py, step * .53, null, palette.ochre, 1.7);
        this.circle(px, py, step * .12, palette.gold);
        continue;
      }
      if (move.index === last && size > 140) {
        this.circle(px, py, step * .14, null, move.color === 1 ? '#f2d993' : '#76501b', 1.25);
      }

    }
    if (config.line) for (const i of config.line) {
      this.circle(startX + i % SIZE * step, startY + Math.floor(i / SIZE) * step, step * .35,
        null, stones.get(i) && stones.get(i).color === 1 ? '#f2d993' : '#78551d', 1.65);
    }
    if (config.preview && config.preview.i >= 0) {
      const { i, color } = config.preview;
      const px = startX + i % SIZE * step;
      const py = startY + Math.floor(i / SIZE) * step;
      this.stone(px, py, step * .435, color, .49);
      this.circle(px, py, step * .55, null, '#285b47', 1.75);
    }
    ctx.restore();
  }

  avatar(x, y, name, index, size = 37, other = this.app.names[1 - index]) {
    const radius = size / 2;
    const role = name === other ? index : name === '小熊' ? 0 : name === '小兔' ? 1 : other === '小熊' ? 1 : other === '小兔' ? 0 : index;
    const portrait = this.portraits[role];
    if (portrait) {
      this.ctx.save();
      this.circle(x, y, radius);
      this.ctx.clip();
      this.ctx.drawImage(portrait, x - radius, y - radius, size, size);
      this.ctx.restore();
      return;
    }
    this.circle(x, y, radius, index ? '#dce7d9' : '#e9e4d2', '#ab905d');
    this.text(Array.from(name || '席')[0], x, y + .2, size * .40,
      { align: 'center', weight: 620, color: palette.deepJade });
  }

  pageTitle(title, back, reserve = 0) {
    const y = this.top;
    if (back) {
      this.press('back', 12, y - 5, 43, 44, () => {
        this.rect(15, y - 1, 36, 36, this.app.pressed === 'back' ? palette.tint : palette.surface, 12);
        this.icon('back', 33, y + 17);
      });
      this.hit('back', 12, y - 5, 43, 44, back);
      this.text(title, 63, y + 17, 24, { weight: 650, title: true, width: this.w - reserve - 78 });
    } else this.text(title, 23, y + 17, 30, { weight: 650, title: true, width: this.w - 46 });
  }

  tabs(current) {
    const y = this.bottom - 52;
    const margin = 23;
    this.rect(0, y - 3, this.w, this.height - y + 3, palette.base);
    this.line(margin, y - 3, this.w - margin, y - 3);
    [['棋室', 'home', 'pair'], ['一起玩', 'plays', 'heart'], ['棋谱', 'archive', 'book']].forEach(([label, page, glyph], i) => {
      const width = (this.w - margin * 2) / 3;
      const x = margin + i * width;
      const id = 'tab-' + page;
      const selected = current === page;
      const color = selected ? palette.jade : palette.mute;
      this.press(id, x, y, width, 49, () => {
        if (selected || this.app.pressed === id) this.rect(x + width / 2 - 21, y + 4, 42, 27, palette.tint, 12);
        this.icon(glyph, x + width / 2, y + 17, color);
        this.text(label, x + width / 2, y + 43, 12, { align: 'center', color, weight: selected ? 620 : 400 });
      });
      this.hit(id, x, y, width, 51, () => page === 'plays' ? this.app.together.showHub() : this.app.go(page));
    });
  }

  scroll(name, top, bottom, contentBottom, draw) {
    this.scrollView = { name, top, bottom, max: Math.max(0, contentBottom - bottom) };
    this.offset = -clamp(this.app.scroll[name] || 0, 0, this.scrollView.max);
    this.clipTop = top;
    this.clipBottom = bottom;
    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, top, this.w, bottom - top);
    ctx.clip();
    ctx.translate(0, this.offset);
    draw();
    ctx.restore();
    this.offset = 0;
    this.clipTop = 0;
    this.clipBottom = this.height;
  }

  row(id, x, y, w, title, detail, action, tag = '', mark = null) {
    const pressed = this.app.pressed === id;
    const center = y + 30;
    this.press(id, x, y, w, 60, () => {
      if (pressed) this.rect(x - 5, y + 4, w + 10, 52, palette.tint, 11);
      const left = mark ? x + 43 : x + 2;
      const reserve = tag ? 72 : 22;
      this.text(title, left, y + 20, 15, { weight: 640, width: x + w - left - reserve });
      this.text(detail, left, y + 42, 12, { color: palette.mute, width: x + w - left - Math.max(reserve, 24) });
      if (mark) mark(x + 14, center);
      if (tag) this.text(tag, x + w - 19, center, 11, { align: 'right', color: palette.jade });
      this.icon('next', x + w - 5, center);
    });
    this.line(x, y + 59, x + w, y + 59);
    this.hit(id, x, y, w, 60, action);
  }

  couple(x, y, w, h, names, detail, preview = false) {
    const ctx = this.ctx;
    const middle = x + w / 2;
    const narrow = h < 166;
    const seatY = y + (h < 140 ? 43 : narrow ? 53 : 65);
    const gap = Math.min(w * .282, 108);
    const glaze = ctx.createLinearGradient(x, y, x + w, y + h);
    glaze.addColorStop(0, '#e1e9da');
    glaze.addColorStop(.48, '#f8f7eb');
    glaze.addColorStop(1, '#d9e6d8');
    this.rect(x, y, w, h, glaze, 16, '#b6c3ad');
    ctx.save();
    ctx.clip();
    const art = this.art || {};
    if (art.plum) ctx.drawImage(art.plum, x, y, 93, 30);
    if (art.vase) ctx.drawImage(art.vase, x + w - 50, y + 2, 49, 65);
    const table = Math.min(w * .32, 119);
    if (art['celadon-table']) ctx.drawImage(art['celadon-table'], middle - table / 2, seatY - table * .35, table, table * .82);
    names.forEach((name, seat) => {
      const px = middle + (seat ? gap : -gap);
      const empty = !preview && seat === 1 && this.app.room.access === 'owner';
      if (empty) {
        this.circle(px, seatY, narrow ? 22 : 28, palette.surface, palette.line);
        this.icon('heart', px, seatY, palette.jade, .85);
      } else this.avatar(px, seatY, name, seat, narrow ? 45 : 58, names[1 - seat]);
      this.text(empty ? '为 TA 留座' : name, px, seatY + (narrow ? 40 : 50), narrow ? 19 : 23,
        { align: 'center', title: true, weight: 620, width: gap * 1.66 });
    });
    this.line(x + 16, y + h - 39, x + w - 16, y + h - 39, 'rgba(112,133,108,.28)');
    const online = this.app.isPartnerHere();
    const statusY = y + h - 19;
    const statusX = middle + (online ? 6 : 0);
    const statusWidth = w - (online ? 48 : 32);
    this.text(detail, statusX, statusY, 12, { align: 'center', color: palette.deepJade, width: statusWidth });
    if (online) this.circle(statusX - Math.min(statusWidth, ctx.measureText(detail).width) / 2 - 9,
      statusY, 2.8, palette.ochre);
    ctx.restore();
  }

  homeSeats(y, height) {
    const app = this.app, ctx = this.ctx;
    const art = this.art || {};
    const middle = this.w / 2;
    if (art.lakeside) {
      ctx.drawImage(art.lakeside, 0, y, this.w, height);
      const wash = ctx.createLinearGradient(0, y, 0, y + height);
      wash.addColorStop(0, 'rgba(237,241,231,.7)');
      wash.addColorStop(.22, 'rgba(245,244,233,0)');
      wash.addColorStop(.76, 'rgba(245,244,233,0)');
      wash.addColorStop(1, palette.paper);
      ctx.fillStyle = wash;
      ctx.fillRect(0, y, this.w, height);
    }
    this.text('五子有你', middle, y + 27, 33, { align: 'center', title: true, weight: 640 });
    this.button('settings', '设置', this.w - 66, y + 4, 55, 44, () => app.go('settings'), 'flat');
    const centerY = y + height * (height < 170 ? .49 : .51);
    const table = Math.min(this.w * .40, height * .72);
    if (art['celadon-table']) ctx.drawImage(art['celadon-table'], middle - table / 2, centerY - table * .34, table, table * .82);
    const portrait = Math.min(66, this.w * .16, height * .28);
    app.names.forEach((name, seat) => {
      const x = this.w * (seat ? .82 : .18);
      const empty = seat === 1 && app.room.access === 'owner';
      if (empty) {
        this.circle(x, centerY, portrait / 2, palette.surface, palette.line);
        this.icon('heart', x, centerY, palette.ochre);
      } else this.avatar(x, centerY, name, seat, portrait);
      const label = name === app.names[1 - seat] && seat === app.room.seat ? name + '（我）' : name;
      this.text(empty ? '为 TA 留座' : label, x, centerY + portrait / 2 + 17, 16,
        { title: true, weight: 600, align: 'center', width: this.w * .32 });
    });
    this.text(app.cloudError ? '联系不上棋室 · 点此重连' : app.presenceText(), middle, y + height - 11, 12,
      { align: 'center', color: palette.deepJade, width: this.w - 44 });
  }

  home() {
    const a=this.app,h=a.homeInfo(),y=this.top,compact=this.w<355;
    const x=compact?15:20,w=this.w-2*x,room=a.room;
    const bottom=this.bottom-56, available=bottom-y;
    const hero=clamp(available-294,151,285);
    const gap=clamp((available-hero-256)/4,5,24);
    const py=y+hero+gap,left=x+14,inner=w-28;
    const dy=py+131+gap, links=dy+70+gap*.5;
    this.scroll('home',y,bottom,links+54,()=>{
      this.homeSeats(y,hero);
      if(a.cloudError) this.hit('home-refresh',x,y+hero-39,w,40,()=>a.refresh());
      const glaze=this.ctx.createLinearGradient(x,py,x+w,py+132);
      glaze.addColorStop(0,'#fffef6');glaze.addColorStop(1,'#f3f6eb');
      this.rect(x,py,w,132,glaze,19,'#c0ceb9');
      if(h.ready){
        this.text('约 TA 下一盘',left,py+21,17,{title:true,weight:650});
        this.text('每手时限',left+inner,py+21,12,{align:'right',color:palette.mute});
        const cell=inner/4;
        this.rect(left,py+40,inner,32,'#e4ecdf',10);
        [['blitz','10 秒'],['classic','30 秒'],['timed45','45 秒'],['slow','不限时']].forEach(([id,label],i)=>{
          const sx=left+cell*i, selected=a.preferredMode===id;
          if(selected)this.rect(sx+2,py+42,cell-4,28,palette.ivory,8,'#94af96');
          this.text(label,sx+cell/2,py+56,13,{align:'center',weight:selected?670:460});
          this.hit('time-'+id,sx,py+34,cell,44,()=>{a.chosenMode=id;a.redraw();});
        });
        this.button('home-一起下棋',a.busy?'正在送出邀请…':a.cloudError?'重新连接':'一起下棋',left,py+81,inner,44,
          a.busy?null:()=>a.cloudError?a.refresh():a.invite(),'primary');
      }else{
        const waiting=h.invitation&&!h.action;
        const repeat=room.offer&&room.offer.by===room.seat;
        const expires=room.offer&&room.offer.expires;
        this.text(h.title,left,py+24,compact?18:20,{title:true,weight:650,width:inner-(h.more?44:0)});
        const detail=[h.detail,expires?a.expiryText(expires):''].filter(Boolean).join(' · ');
        this.text(detail,left,py+54,compact?12:13,{color:palette.mute,width:inner});
        if(h.more)this.button('invite-more','···',x+w-51,py+2,44,44,h.more,'flat');
        if(waiting&&repeat){
          this.button('send-again','微信提醒 TA',left,py+79,inner*.59,44,()=>a.together.shareOffer(room.offer),'primary');
          this.button('withdraw-offer','撤回邀约',left+inner*.59,py+79,inner*.41,44,
            a.busy?null:()=>a.act('cancel',{offer:room.offer.id}),'flat');
        }else{
          const sec=h.secondary,main=sec?inner*.59:inner;
          const label=a.busy?'正在同步…':h.label;
          this.button(h.invitation?'join-table':'home-'+h.label,label,left,py+79,main,44,a.busy?null:h.action,h.action?'primary':'quiet');
          if(sec)this.button('home-'+sec[0],sec[0],left+main,py+79,inner-main,44,a.busy?null:sec[1],'flat');
        }
      }
      const mail=a.letters.homeMail;
      const id='open-plays';
      this.rect(x,dy,w,67,a.pressed===id?'#d2e3cf':'#e2eddd',17,'#b4cbb6');
      togetherUI.emblem(this,'bridge',x+33,dy+33,1.05);
      this.text('一起玩',x+65,dy+22,19,{weight:650,title:true});
      this.text(mail?'收到另一半的回信':'5 种下法 · 还有四封棋盘来信',x+65,dy+46,12,{color:palette.deepJade,width:w-(mail?153:87)});
      this.hit(id,x,dy,w-(mail?90:0),67,()=>a.together.showHub());
      if(mail)this.button('home-mail','看信',x+w-86,dy+11,75,45,()=>a.letters.open(mail,true),'primary');
      else this.icon('next',x+w-18,dy+34);
      this.line(this.w/2,links+11,this.w/2,links+41,'#afc5b3');
      const local=a.storage.local;
      const sec=local&&a.remaining(local,true);
      this.button('resume-local',local?sec==null?'接着下同屏':'同屏 · 余 '+sec+' 秒':'同屏对弈',x,links,w/2-2,49,
        ()=>local?a.startLocal(local.mode):a.startMenu(),'flat');
      this.button('computer','人机练习',this.w/2+2,links,w/2-2,49,()=>a.go('computer'),'flat');
    });
    this.tabs('home');
  }


  modes() {
    const app = this.app;
    const x = 23, y = this.top, w = this.w - x * 2;
    this.pageTitle('选择玩法', () => app.go('home'));
    const infoY = y + 67;
    this.text('同屏对弈 · 两个人轮流落子', x, infoY, 13, { color: palette.mute, width: w });
    const listY = infoY + 22;
    this.scroll('modes', listY, this.bottom, listY + modes.length * 63 + 5, () => {
      this.line(x, listY, x + w, listY);
      modes.forEach((mode, index) => {
        const detail = mode.id === 'slow' ? '每手不限时' : mode.detail;
        this.row('mode-' + mode.id, x, listY + index * 63, w, mode.name, detail,
          () => app.selectMode(mode.id), '', (left, center) =>
            this.text(mode.seconds || '∞', left + 4, center, 22, { align: 'center', title: true, color: palette.jade }));
      });
    });
  }

  settings() {
    const app = this.app;
    this.pageTitle('我们的棋室', () => app.go('home'));
    const y = this.top + 57, x = 23, w = this.w - x * 2;
    const { access, seat } = app.room;
    const canEdit = ['owner', 'bound'].includes(access);
    this.scroll('settings', y, this.bottom, y + 481 + (canEdit ? 60 : 0), () => {
      this.couple(x, y, w, 160, app.names, app.presenceText());
      let rowY = y + 181;
      if (access !== 'bound') {
        this.row('settings-pair', x, rowY, w, '双人配对', '绑定后可联机、同步共同棋谱', () => app.openPair('settings'), '',
          (left, center) => this.icon('pair', left, center));
        rowY += 60;
      }
      if (canEdit) {
        this.row('settings-name', x, rowY, w, '我的情侣昵称', app.names[seat], () => app.editName());
        rowY += 60;
      }
      this.row('settings-feedback', x, rowY, w, '落子轻震', '确认落子时提供触感', () => app.toggleFeedback(),
        app.storage.feedback ? '已开启' : '已关闭');
      this.row('settings-sound', x, rowY + 60, w, '落子声', '棋子落盘时轻响一声', () => app.toggleAudio('sound'),
        app.storage.sound ? '已开启' : '已关闭');
      this.row('settings-music', x, rowY + 120, w, '棋室配乐', '对局时播放轻柔的拨弦旋律', () => app.toggleAudio('music'),
        app.storage.music ? '已开启' : '已关闭');
      if (access === 'bound') this.row('unbind', x, rowY + 240, w, '解除配对', '与' + app.partnerName + '解除棋室绑定', () => app.confirmUnbind());
      this.row('settings-refresh', x, rowY + 180, w, '刷新连接', app.cloudError ? '连接中断，点这里再试一次' :
        app.roundTrip > 0 ? '上次同步用时 ' + (app.roundTrip >= 1000 ? (app.roundTrip / 1000).toFixed(1) + ' 秒' : app.roundTrip + ' 毫秒') : '更新棋室和在线状态', () => app.refresh());
    });
  }

  pairSteps(x,y,w,step,compact) {
    const labels = ['发配对卡', '申请加入', '两边核对'];
    const cell = w / 3;
    for(let n=0;n<2;n++) {
      const cx=x+(n+.5)*cell,dy=y+(compact?13:19);
      this.line(cx+15,dy,cx+cell-15,dy,n<step?'#92ae91':palette.line,1.5);
    }
    labels.forEach((label,index)=>{
      const cx=x+(index+.5)*cell,cy=y+(compact?13:19);
      const done=index<step,on=index===step;
      const color=on?palette.jade:done?palette.deepJade:palette.mute;
      this.circle(cx,cy,10,on?palette.jade:done?palette.tint:palette.surface,on?palette.jade:palette.line);
      if(done)this.icon('check',cx,cy,color,.76);
      else this.text(index+1,cx,cy,12,{color:on?palette.ivory:color,align:'center',weight:660});
      this.text(label,cx,cy+(compact?22:27),compact?12:13,{align:'center',color,weight:on?650:440});
    });
  }

  pair() {
    const a=this.app,r=a.room;
    const close=()=>{
      a.entry={};
      if(r.access!=='waiting')a.pairIntent=a.sharedPair&&a.storage.pairIntent||null;
      a.go(a.pairBack||'home');
    };
    const incoming=r.access==='owner' && a.entry.pair && (!r.pairing||r.pairing.code!==a.entry.pair);
    const preview=r.pairPreview, pin=!incoming&&r.applicant&&r.applicant.pin||r.pin;
    const asker=preview&&(preview.inviterNickname===undefined?preview.inviter:preview.inviterNickname);
    const nickname=a.joinName||(r.nicknames&&r.nicknames[0])||(asker==='小兔'?'小熊':'小兔');
    const names=incoming?[preview&&preview.inviter?asker||(nickname==='小熊'?'小兔':'小熊'):'邀请人',nickname]:
      r.applicant?[a.names[0],r.applicant.name]:a.names;
    let title,desc,primary,secondary,status,expiry;
    if(r.access==='bound' && a.entry.pair){
      title=preview&&preview.expired?'这张配对卡已失效':'你和'+a.partnerName+'已配对';
      desc=preview&&preview.blocked?'这张卡来自另一间棋室。原来的配对会继续保留。':'可以请对方重新邀请。';
      primary=['回到我的棋室',close];
      if(preview&&preview.blocked)secondary=['switch-pair','了解解除当前配对',()=>a.confirmUnbind()];
    }else if(r.access==='bound'){
      title='两个人都到了';desc='欢迎回到你们的棋室。';primary=['回到棋室',close];
    }else if(r.access==='waiting'){
      title='等对方确认';desc='和 TA 核对这 6 位。配对后自动进入棋室。';
      primary=r.review?['微信提醒 TA 核对',()=>a.remindOwner()]:['刷新申请进度',()=>a.refresh()];
      secondary=['withdraw-join','撤回我的申请',()=>a.withdrawJoin()];
      expiry=r.expires;
    }else if(incoming){
      if(!preview||a.cloudError){
        title='正在核对邀请';desc='连上棋室后，再决定是否加入。';primary=['重新连接',()=>a.refresh()];
      }else if(preview.expired){
        title='这张配对卡已失效';desc='请另一半在棋室重新发一张给你。';primary=['回到棋室',close];
      }else{
        title='和'+names[0]+'开间棋室？';
        desc='等 TA 确认配对后，就能共享新棋谱。';
        primary=['我想加入',()=>a.pairGuest()];
        secondary=['join-nickname',a.joinName?'我的称呼 · '+a.joinName:'选个称呼（选填）',()=>a.editJoinName()];
        expiry=preview.expires;
      }
    }else if(r.access==='owner'&&r.applicant){
      title=r.applicant.name+'想加入';
      desc='在微信核对这 6 位，相同再确认配对。';
      primary=['确认是 TA',()=>a.approvePair(true)];
      secondary=['pair-reject','婉拒这份申请',()=>a.approvePair(false)];expiry=r.pairing&&r.pairing.expires;
    }else if(r.access==='owner'){
      const sent=r.pairing&&a.sharedPair===r.pairing.code;
      const blocked=r.pairing&&r.pairing.blocked;
      title=blocked?'对方已经配对':sent?'给 TA 留好座了':'另一张椅子留给你';
      desc=blocked?'对方处理好原来的配对后，可以重新打开卡片。':'把配对卡发给另一半。TA 申请后，由你核对并确认。';
      primary=[sent?'再发一次配对卡':'微信邀请另一半',()=>a.pairOwner()];
      secondary=['pair-nickname','我的称呼',()=>a.editName()];
      expiry=r.pairing&&r.pairing.expires;
    }else{
      title='连接你们的棋室';desc=a.cloudError?'网络暂时不稳定，可以再试一次。':'正在核对邀请…';primary=['重新连接',()=>a.refresh()];
    }
    const x=20,w=this.w-x*2,y=this.top+51;
    const space=this.bottom-y,tight=space<565,h=space<460?136:tight?156:175;
    const progress=!!expiry && !a.cloudError && !(r.pairing&&r.pairing.blocked&&!incoming);
    const step=pin?2:incoming||a.sharedPair?1:0;
    const showSteps=progress&&space>=435;
    const intro=y+h+(showSteps?(space<460?76:tight?86:112):32);
    const codeHeight=tight?44:61;
    const buttons=intro+(pin?codeHeight+(tight?78:101):tight?81:100);
    this.pageTitle('情侣配对',close);
    status=a.cloudError?'网络不太稳 · 重新连接后继续':expiry?'配对卡 · '+a.expiryText(expiry):a.presenceText();
    if(!a.cloudError&&a.pairPlan&&r.access!=='bound')status=a.togetherTitle()+(expiry?'｜'+a.expiryText(expiry):'');
    this.scroll('pair',y,this.bottom,buttons+(tight?98:111),()=>{
      this.couple(x,y,w,h,names,status,!!(incoming||r.applicant));
      if(showSteps)this.pairSteps(x,y+h+(tight?9:19),w,step,tight);
      this.text(title,x,intro,tight?20:23,{weight:660,title:true,width:w});
      togetherUI.paragraph(this,desc,x,intro+(tight?28:34),w,tight?14:15,tight?21:23,2);
      if(pin){
        const top=intro+(tight?68:84),mid=top+codeHeight/2;
        this.rect(x,top,w,codeHeight,'#f9f4e4',13,'#d9c496');
        this.text('两边核对码',x+16,mid,13,{color:palette.ochre,weight:590});
        this.text(pin.toUpperCase().split('').join(' '),x+w-16,mid,tight?20:24,{align:'right',weight:670,width:w-113});
      }
      const expired=expiry&&a.expiryText(expiry)==='已过期';
      const retry=a.cloudError||expired;
      this.button('pair-primary',a.busy?'正在确认…':retry?'刷新配对进度':primary[0],x,buttons,w,48,
        a.busy?null:retry?()=>a.refresh():primary[1],'primary');
      const revoke=r.access==='owner'&&!r.applicant&&!incoming&&r.pairing&&a.sharedPair===r.pairing.code;
      if(secondary)this.button(secondary[0],secondary[1],x,buttons+53,revoke?w/2:w,44,a.busy?null:secondary[2],'flat');
      if(revoke)this.button('revoke-pair','撤回配对卡',x+w/2,buttons+53,w/2,44,()=>a.revokePair(),'flat');
    });
  }

  magnify(i, moves, previewColor) {
    const grid = this.grid;
    if (!grid || !Number.isInteger(i) || i < 0 || i >= SIZE * SIZE) return;
    const col = i % SIZE, row = Math.floor(i / SIZE);
    const px = grid.x + col * grid.step, py = grid.y + row * grid.step;
    // Keep the lens off the finger, inside the board and below the chess clock.
    const above = py - grid.y >= 152;
    const x = clamp(above ? px : px + (px < this.w / 2 ? 105 : -105), 57, this.w - 57);
    const y = above ? py - 110 : Math.max(grid.y + 41, py);
    const ctx = this.ctx;
    ctx.save();
    ctx.shadowColor = 'rgba(25,56,39,.25)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 3;
    this.rect(x-51,y-45,102,111,palette.surface,17,palette.jade);
    ctx.shadowColor = 'transparent';
    const pitch = 29;
    const left = col === 0 ? 0 : -1, right = col === SIZE-1 ? 0 : 1;
    const top = row === 0 ? 0 : -1, bottom = row === SIZE-1 ? 0 : 1;
    for (let dx=left; dx<=right; dx++)
      this.line(x+dx*pitch,y+top*pitch,x+dx*pitch,y+bottom*pitch,'#79957f',1);
    for (let dy=top; dy<=bottom; dy++)
      this.line(x+left*pitch,y+dy*pitch,x+right*pitch,y+dy*pitch,'#79957f',1);
    let occupied = false;
    for (const move of moves) {
      const dx = move.i%SIZE-col, dy = Math.floor(move.i/SIZE)-row;
      if (Math.abs(dx)>1 || Math.abs(dy)>1) continue;
      if (!dx && !dy) occupied = true;
      this.stone(x+dx*pitch,y+dy*pitch,11,move.color);
    }
    if (!occupied) this.stone(x,y,11,previewColor,.72);
    this.circle(x,y,14,null,occupied?'#a34225':palette.jade,2);
    this.text(occupied ? pointLabel(i)+' · 有棋' : pointLabel(i),x,y+53,14,
      {align:'center',weight:670,color:occupied?'#a34225':palette.deepJade});
    ctx.restore();
  }

  gameFrame() {
    const available = this.bottom - this.top - 185;
    const board = Math.max(100, Math.min(this.w - 26, available));
    const y = this.top + 92 + clamp((available - board) * .32, 0, 65);
    return { board, x: (this.w - board) / 2, y };
  }

  gameClock(y, game, first, remaining) {
    const app = this.app;
    const cx = this.w / 2;
    const wing = cx - 55;
    this.line(14, y + 61, this.w - 14, y + 61);
    [first, 1 - first].forEach((seat, index) => {
      const x = index ? this.w - wing / 2 - 11 : wing / 2 + 11;
      const cpu = game.source === 'computer';
      const name = cpu ? seat === 1 ? '电脑' : app.names[app.room.seat || 0] : (game.seatNames || app.names)[seat];
      const active = !game.arrivals && seat === game.turn;
      const color = game.black === seat ? '黑' : '白';
      const remote = app.mode === 'remote';
      const waiting = remote && app.pendingMove && app.pendingMove.id === game.id && app.pendingMove.ply === game.moves.length;
      const state = game.arrivals ? game.arrivals[seat] ? '已入座' : '待入座'
        : active ? waiting ? '同步中' : cpu && seat === 1 ? '思考中' : remote && !index ? '你落子' : '落子'
        : remote && index && !app.isPartnerHere() ? app.cloudError ? '待重连' : '离开中' : '等待';
      if (active) this.rect(x - wing / 2 + 3, y + 2, wing - 6, 54, palette.active, 10);
      this.text(name, x, y + 20, 15, { align: 'center', weight: 620, width: wing - 8 });
      this.text(color + '棋 · ' + state, x, y + 42, 12,
        { align: 'center', color: active ? palette.jade : palette.mute, width: wing - 6 });
    });
    const timed = remaining !== null;
    const urgent = timed && !game.arrivals && remaining <= 5;
    const color = urgent ? '#a34225' : palette.deepJade;
    this.line(cx - 43, y + 14, cx - 43, y + 47);
    this.line(cx + 43, y + 14, cx + 43, y + 47);
    this.text(timed ? String(remaining).padStart(2, '0') : '∞', cx, y + 30.5, 29,
      { align: 'center', color, weight: 700, width: 76 });
  }

  game() {
    const app = this.app;
    const game = app.currentGame();
    if (!game) {
      this.pageTitle('正在打开棋局', () => app.go('home'));
      return;
    }
    const local = app.mode === 'local';
    const computer = game.source === 'computer';
    const y = this.top - 5;
    const title = computer ? levelFor(game.difficulty).name + '人机' : modeFor(game.mode).name;
    this.button('back', game.arrivals ? '离桌' : '返回', 10, y, 76, 44, () => computer ? app.leaveComputer() : game.arrivals ? app.leaveTable() : app.leaveBoard(), 'quiet', 'back');
    const banner = { x: 91, y, w: this.w - 182 };
    const otherOffer = app.room.offer && app.room.offer.by !== app.room.seat && app.room.offer;
    if ((computer || local) && app.room.game) {
      const waiting = app.room.game;
      this.button('join-' + waiting.id, 'TA 在等你 · 入座', banner.x, y, banner.w, 44,
        () => app.joinFromPractice(waiting.id), 'primary');
    } else if ((computer || local) && otherOffer) {
      this.button('game-offer', 'TA 约你 · 查看', banner.x, y, banner.w, 44, () => app.acceptOffer(otherOffer), 'primary');
    } else if (!local && !computer && app.cloudError) {
      this.button('retry-game', '网络断开 · 重试', banner.x, y, banner.w, 44, () => app.refresh());
    } else if (game.draw !== null && !local && !computer) {
      this.button('draw-pending', game.draw === app.room.seat ? '等 TA 回应和棋' : '和棋请求 · 查看',
        banner.x, y, banner.w, 44, game.draw === app.room.seat ? null : () => app.answerDraw());
    } else this.text(title, this.w / 2, y + 22, 20, { align: 'center', title: true, width: this.w - 188 });
    this.button('game-menu', '菜单', this.w - 86, y, 76, 44, game.arrivals ? null : () => app.gameMenu());
    const remaining = game.arrivals ? modeFor(game.mode).seconds || null : app.remaining(game);
    const first = local ? game.black : computer ? 0 : app.room.seat;
    this.gameClock(y + 52, game, first, remaining);

    const available = this.bottom - (y + 123) - 46;
    const size = Math.max(100, Math.min(this.w - 8, available));
    const left = (this.w - size) / 2;
    const top = y + 123 + Math.min(32, Math.max(0, (available - size) * .25));
    const foot = top + size + 2;
    const mine = app.mayPlace(game);
    const previewSeat = local ? game.turn : first;
    const preview = app.selection < 0 ? null : { i: app.selection, color: previewSeat === game.black ? 1 : 2 };
    const pending = app.pendingMove && app.pendingMove.id === game.id &&
      app.pendingMove.ply === game.moves.length && app.pendingMove;
    const moves = pending ? [...game.moves, pending] : game.moves;
    this.board(left, top, size, { moves, preview, pending, playing: true, interactive: !game.arrivals });
    if (game.arrivals) {
      const count = app.startCount(game);
      const caption = app.cloudError ? '正在等重连' : game.started ? count ? count + ' 秒后开局' : '正在开局' : '待开局 · 等双方入座';
      this.rect(this.w / 2 - 97, top + size / 2 - 22, 194, 44, palette.surface, 13);
      this.text(caption, this.w / 2, top + size / 2, 19, { align: 'center', weight: 650 });
      this.text(app.cloudError ? '点上方重试，连上后核对开局' : game.started ? '双方已入座，倒数后开局' :
        game.arrivals[1 - app.room.seat] ? '对方已入座，正在核对你的座位' : '等对方回到棋盘再开始，离桌后可回来', left + 8, foot + 22, 13, { color: palette.mute, width: size - 16 });
      return;
    }
    const finger = app.touch;
    if (finger && finger.board === game.id && (finger.magnify || finger.moved) && !app.committing)
      this.magnify(finger.hover, moves, previewSeat === game.black ? 1 : 2);
    const detail = pending ? pointLabel(pending.i) + (app.cloudError || Date.now() - app.sentAt >= palette.motion.slow
      ? ' 正在核对落子，请勿重复提交' : ' 落子同步中')
      : !local && !computer && app.cloudError ? preview ? '选点已保留，重新连接后再确认' : '等网络恢复后核对棋局'
      : remaining === 0 ? '正在确认超时结果'
      : preview ? mine ? '再点此处落子' : '已预选，轮到你时再点一次'
        : mine ? '点选交叉点，可滑动微调' : '等对方落子时，可以先选点';
    const place = preview && mine && !app.committing && remaining !== 0 &&
      (local || computer || !app.cloudError && !app.busy);
    const wide = clamp(size * .34, 92, 128);
    const controls = place ? wide + 62 : preview ? 64 : 0;
    this.text(detail, left + 8, foot + 22, 13,
      { color: preview ? palette.jade : palette.mute, width: size - controls - 14 });
    if (preview) this.button('clear', '取消', left + size - controls, foot, place ? 58 : 64, 44, () => app.clearSelection(), 'flat');
    if (place) {
      const target = preview.i;
      this.button('place-' + game.id + '-' + game.moves.length + '-' + target, '落在 ' + pointLabel(target),
        left + size - wide, foot, wide, 44, () => app.tapBoard(target), 'primary');
    }
  }

  practiceInvitation(x, y, w) {
    const app = this.app;
    const game = app.room.game;
    this.button('join-' + game.id, app.partnerName + '在棋桌等你呢 · 去入座', x, y, w, 44,
      () => app.joinFromPractice(game.id), 'primary');
  }

  computer() {
    const app = this.app;
    const x = 23, y = this.top + 57, w = this.w - x * 2;
    this.pageTitle('人机对战', () => app.go('home'));
    const practice = app.computerGame && !app.computerGame.ended;
    const listY = y + (app.room.game ? 162 : 111) + (practice ? 51 : 0);
    this.scroll('computer', y, this.bottom, listY + levels.length * 65 + 13, () => {
      this.rect(x, y, w, 88, palette.surface, 14);
      this.rect(x + w - 72, y + 16, 55, 55, palette.tint, 13);
      this.icon('computer', x + w - 44.5, y + 43, palette.jade, 1.5);
      this.text('选个难度', x + 14, y + 30, 20, { title: true, weight: 650, width: w - 99 });
      this.text('单人不限时，随时开局', x + 14, y + 58, 12, { color: palette.mute, width: w - 99 });
      if (app.room.game) this.practiceInvitation(x, y + 101, w);
      if (practice) this.button('resume-computer', '继续刚才的练习', x, listY - 52, w, 44,
        () => { app.mode = 'computer'; app.go('game'); }, 'primary');
      this.line(x, listY, x + w, listY);
      levels.forEach((level, index) =>
        this.row('computer-' + level.id, x, listY + index * 65, w, level.name, level.detail,
          () => app.startComputer(level.id), '', (left, center) => {
            for (let step = 0; step < 3; step++) {
              const height = 6 + step * 4;
              this.rect(left - 8 + step * 7, center + 7 - height, 4, height,
                step <= index ? palette.jade : palette.line, 2);
            }
          }));
    });
  }

  archiveChart(x, y, w, stats, seat) {
    const cx = x + Math.min(w * .24, 86), cy = y + 66;
    const other = 1 - seat;
    const values = [stats.wins[seat], stats.wins[other]];
    const total = values[0] + values[1];
    const colors = [palette.jade, palette.ochre];
    const names = this.app.names;
    const labels = [names[seat], names[other]];
    this.rect(x, y, w, 132, palette.surface, 17);
    this.circle(cx, cy, 44, null, palette.line, 10);
    let angle = -Math.PI / 2;
    values.forEach((count, i) => {
      if (!count || !total) return;
      const span = Math.PI * 2 * count / total;
      const gap = count === total ? 0 : Math.min(.032, span / 5);
      const ctx = this.ctx;
      ctx.beginPath();
      ctx.arc(cx, cy, 44, angle + gap, angle + span - gap);
      ctx.lineWidth = 10;
      ctx.strokeStyle = colors[i];
      ctx.stroke();
      angle += span;
    });
    this.text(total, cx, cy - 5, 26, { align: 'center', weight: 650, width: 68 });
    this.text('胜负局数', cx, cy + 18, 10, { align: 'center', color: palette.mute });
    const left = cx + 65, right = x + w - 15;
    values.forEach((count, i) => {
      const row = cy - 18 + i * 36;
      this.circle(left, row, 3.5, colors[i]);
      this.text(labels[i], left + 11, row, 13, { width: right - left - 48 });
      this.text(count + ' 胜', right, row, 14, { align: 'right', weight: 620, color: colors[i] });
    });
  }

  archive() {
    const app = this.app;
    this.pageTitle('我们的棋谱', null, 100);
    if (app.historyFailure) this.button('history-retry', '重试', this.w - 84, this.top - 4, 66, 44, () => app.loadHistory());
    else this.button('together-memories','双人回忆',this.w-121,this.top-4,108,44,()=>app.together.memories(),'quiet','heart');
    const y = this.top + 51, x = 22, w = this.w - 2 * x;
    const { items, stats, more } = app.history;
    const seat = app.room.seat === 1 ? 1 : 0;
    const practice = app.archiveMode === 'practice';
    const recent = (app.history.recent || items).filter(row => row.source !== 'practice' && (row.winner === 0 || row.winner === 1)).slice(0, 8).reverse();
    const compact = this.bottom - y < 560;
    const chartY = y + 57;
    const chart = !practice && (stats.total || stats.draws || stats.wins.some(Boolean));
    const trendY = chart ? chartY + (compact && !app.showChart ? 82 : 151) : chartY + 7;
    const listY = !practice && recent.length ? trendY + 74 : trendY;
    const outcome = row => row.winner === seat ? '胜' : '负';
    const colorFor = row => row.winner === null ? palette.mute : row.winner === seat ? palette.jade : palette.ochre;
    let cursor = listY + 25;
    let lastDay;
    const records = items.map(row => {
      const day = Math.floor((row.ended + 8 * 3600000) / 86400000);
      const header = day !== lastDay;
      lastDay = day;
      if (header) cursor += 32;
      const top = cursor;
      cursor += 55;
      return { row, top, header };
    });
    this.scroll('archive', y, this.bottom - 56, cursor + (more ? 60 : !items.length ? 240 : 12), () => {
      const filters = [[0, '全部时间'], [7, '近 7 天'], [30, '近 30 天']];
      const types = [['all', '全部对局'], ['remote', '异地对弈'], ['local', '同屏对弈'], ['practice', '双人练习']];
      const filter = (id, title, rows, current, left, choose) => {
        const selected = rows.find(row => row[0] === current) || rows[0];
        const width = (w - 10) / 2;
        this.button(id, selected[1], left, y, width, 44,
          () => app.sheet(rows.map(row => row[1] + (row === selected ? ' ✓' : '')), i => choose(rows[i][0]), title),
          current === rows[0][0] ? 'quiet' : 'primary');
        const cx = left + width - 15, cy = y + 22;
        const color = current === rows[0][0] ? palette.mute : palette.ivory;
        this.line(cx-4,cy-2,cx,cy+2,color,1.5);
        this.line(cx,cy+2,cx+4,cy-2,color,1.5);
      };
      filter('filter-type','想找哪种对局？',types,app.archiveMode,x,id => app.setArchiveMode(id));
      filter('filter-time','想看哪段时间？',filters,app.range,x+(w+10)/2,days => app.setRange(days));
      if (chart) {
        if (compact && !app.showChart) {
          this.rect(x,chartY,w,68,palette.surface,14);
          [seat,1-seat].forEach((person,index) => {
            const left = x + 13 + index * (w - 28) / 2;
            this.avatar(left+14,chartY+34,app.names[person],person,29);
            this.text(app.names[person],left+35,chartY+22,13,{weight:600,width:(w-28)/2-40});
            this.text(stats.wins[person]+' 胜',left+35,chartY+45,14,{weight:650,color:index?palette.ochre:palette.jade});
          });
          this.icon('next',x+w-13,chartY+34,palette.mute);
        } else this.archiveChart(x, chartY, w, stats, seat);
        if (compact) this.hit('archive-chart', x, chartY, w, app.showChart ? 132 : 68, () => {
          app.showChart = !app.showChart;
          app.scroll.archive = 0;
          app.redraw();
        });
      }
      if (!practice && recent.length) {
        this.text('最近 ' + recent.length + ' 局', x, trendY + 8, 15, { weight: 620 });
        this.text('从早到晚', x + w, trendY + 8, 11, { align: 'right', color: palette.mute });
        const step = Math.min(42, (w - 26) / 7);
        const center = trendY + 42;
        this.line(x + 13, center, x + 13 + (recent.length - 1) * step, center, palette.line);
        recent.forEach((row, i) => {
          const cx = x + 13 + i * step;
          const id = 'recent-' + row.id;
          this.circle(cx, center, app.pressed === id ? 10 : 12, colorFor(row));
          this.hit(id, cx - step / 2, center - 21, step, 42, () => app.openRecord(row.id, 'replay'));
          this.text(outcome(row), cx, center, 12, { align: 'center', color: palette.base, weight: 620 });
        });
      }
      this.text('对局记录', x, listY + 8, 18, { title: true, weight: 650 });
      if (!practice && stats.total) this.text('共 ' + stats.total + ' 局 · ' + stats.draws + ' 和', x+w, listY + 8, 12,
        { align:'right', color:palette.mute });
      if (!items.length) {
        const filterActive = app.range || app.archiveMode !== 'all';
        const message = app.historyFailure ? '暂时没连上棋室，原棋谱仍会保留'
          : app.historyLoading ? '正在找回你们的棋谱…' : filterActive ? '这段时间还没有这样的对局' : '下完第一盘棋，就来这里一起回看';
        const mid = this.w/2;
        this.board(mid-46,listY+36,92,{moves:[{i:111,color:1},{i:127,color:2},{i:96,color:1},{i:128,color:2},{i:112,color:1}]});
        this.text(message,mid,listY+156,14,{color:palette.mute,align:'center',width:w});
        if (!app.historyLoading) this.button('empty-archive',app.historyFailure ? '再连一次' : filterActive ? '查看全部对局' : '去棋室下棋',
          x+22,listY+183,w-44,46,()=> {
            if (app.historyFailure) app.loadHistory();
            else if (filterActive) { app.range=0; app.archiveMode='all'; app.scroll.archive=0; app.loadHistory(); }
            else app.go('home');
          },'quiet');
      }
      records.forEach(({ row, top, header }) => {
        if (top + 55 + this.offset < y || top - 32 + this.offset > this.clipBottom) return;
        if (header) this.text(dateLabel(row.ended), x, top - 13, 12, { color: palette.mute, weight: 600 });
        const id = 'record-' + row.id;
        this.press(id, x, top, w, 55, () => {
          if (app.pressed === id) this.rect(x - 4, top, w + 8, 54, palette.tint, 10);
          const stamp = new Date(row.ended + 8 * 3600000).toISOString().slice(11, 16);
          this.text(stamp, x, top + 24, 13, { color: palette.mute });
          const left = x + 51;
          this.text(modeFor(row.mode).name, left, top + 16, 15, { weight: 620 });
          const detail = [row.personal ? '配对前 · 仅本机' : localLabel[row.source], Number.isInteger(row.count) ? row.count + ' 手' : '', row.reason, row.pending ? '待同步' : ''].filter(Boolean);
          this.text(detail.join(' · '), left, top + 37, 11, { color: palette.mute, width: w - 62 });
          const result = row.personal ? '本机' : row.winner === null ? '和棋' : row.winner === seat ? '胜' : '负';
          this.text(result, x + w - 19, top + 16, 14, { align: 'right', weight: 650, color: colorFor(row) });
          this.icon('next', x + w - 4, top + 17, palette.mute, .78);
          this.line(left, top + 54, x + w, top + 54);
        });
        this.hit(id, x, top, w, 55, () => app.openRecord(row.id, 'replay'));
      });
      if (more) this.button('more', '加载更多', x, cursor + 4, w, 45, () => app.loadHistory(true));
    });
    this.tabs('archive');
  }

  record() {
    const app = this.app;
    const game = app.record;
    if (!game) { this.archive(); return; }
    const area = this.gameFrame();
    const end = app.page === 'result';
    const isDraw = game.winner === null;
    const computer = game.source === 'computer';
    const winner = computer ? (game.winner === 1 ? '电脑' : '你') : (game.seatNames || app.names)[game.winner];
    const outcome = isDraw ? '心有灵犀，这局和棋' : winner + '获胜';
    const back = computer ? (end ? () => app.go('computer') : () => app.recordPage('result'))
      : () => !end && app.replayReturn === 'result' ? app.recordPage('result') : app.go(end ? 'home' : 'archive');
    const replayInvite = !end && app.room.game && app.room.game.arrivals;
    this.pageTitle(end ? '对局结果' : '整局回放', back, !end ? 83 : 0);
    if (!end && !replayInvite && !computer && game.moves.length) this.button('replay-more', '更多', this.w-85, this.top-3,70,44,
      app.busy ? null : () => app.pairReplay.menu(),'quiet');
    if (replayInvite) this.button('replay-join', '去入座', this.w - 90, this.top - 3, 74, 44,
      () => app.joinFromPractice(app.room.game.id), 'quiet');
    this.icon(computer ? 'computer' : isDraw ? 'pair' : 'heart', area.x + 10, area.y - 35, palette.jade, .88);
    this.text(outcome, area.x + 28, area.y - 34, 20, { title: true, weight: 650, width: area.board - 30 });
    const sub = [computer ? levelFor(game.difficulty).name + '人机' : modeFor(game.mode).name,
      game.reason, game.moves.length + ' 手'].filter(Boolean);
    if (game.series) sub.push('比分 ' + game.series.wins.join(' : '));
    const caption = !end && app.pairReplay.caption;
    this.text(caption || sub.join(' · '), area.x + 2, area.y - 12, caption ? 12 : 11, { color: palette.mute, width: area.board - 4 });
    this.board(area.x, area.y, area.board, {
      interactive: !end, moves: game.moves.slice(0, app.ply), line: app.ply === game.moves.length ? game.line : null,
    });
    const foot = area.y + area.board + 8;
    const width = area.board, gap = 8, half = (width - gap) / 2;
    if (end) {
      const online = !computer && game.source !== 'local';
      const next = online && app.room.nextRound && app.room.nextRound.after === game.id ? app.room.nextRound : null;
      const ownReady = next && next.ready[app.room.seat];
      if (next) {
        this.text(app.readinessText(next), area.x + 2, foot + 12, 12,
          { color: palette.mute, width: width - (ownReady ? 138 : 64) });
        this.button('replay-result', '回放', area.x + width - 58, foot - 9, 58, 40,
          !app.busy && game.moves.length ? () => app.replayResult() : null, 'flat');
        if (ownReady) this.button('unready-result', '撤回', area.x + width - 119, foot - 9, 58, 40,
          app.busy ? null : () => app.setReady(next, false), 'flat');
        this.button('rest-result', '今天先到这', area.x, foot + 32, half, 44,
          app.busy ? null : () => app.rest(next.after));
        const share = ownReady && !app.isPartnerHere();
        const action = share ? () => app.shareRound(next) : ownReady ? null : () => app.rematch();
        this.button('rematch-result', share ? '发到微信' : ownReady ? '我已准备' : '再来一局',
          area.x + half + gap, foot + 32, half, 44, app.busy ? null : action, ownReady ? 'quiet' : 'primary');
      } else {
        if ((computer || game.source === 'local') && app.room.game) this.practiceInvitation(area.x, foot - 13, width);
        else this.text(computer ? '本局为单人练习' : '已保存整局棋谱', area.x + 2, foot + 13, 12, { color: palette.mute });
        this.button('replay-result', '整局回放', area.x, foot + 31, half, 45,
          game.moves.length ? () => app.replayResult() : null, 'quiet', 'play');
        this.button('rematch-result', online ? '回到棋室' : '再来一局', area.x + half + gap, foot + 31, half, 45,
          online ? () => app.go('home') : () => app.rematch(), 'primary');
      }
      return;
    }
    const full = game.moves.length;
    this.text(app.ply + ' / ' + full, area.x + 1, foot + 13, 12, { color: palette.mute, width: 71 });
    const tx = area.x + 74;
    const trackWidth = width - 79;
    const progress = full ? app.ply / full : 0;
    this.rect(tx, foot + 12, trackWidth, 3, palette.line, 1);
    if (progress) this.rect(tx, foot + 12, trackWidth * progress, 3, palette.jade, 1);
    this.circle(tx + trackWidth * progress, foot + 13.5, 6, palette.jade);
    if (full) this.hit('replay-track', tx, foot - 8, trackWidth, 39, () => {});
    const step = Math.min(85, Math.floor((width - 2*gap) * .29)), right = area.x + width - step;
    const jump = n => { app.pauseReplay(); app.setPly(n); };
    this.hit('replay-reset',area.x,foot-8,70,39,() => jump(0));
    this.button('replay-prev','上一手',area.x,foot+31,step,45,app.ply>0?()=>jump(app.ply-1):null);
    this.button('replay-toggle', app.playback ? '暂停' : app.ply === full ? '重新播放' : app.ply ? '继续播放' : '播放',
      area.x + step + gap, foot + 31, width - 2 * (step + gap), 45, full ? () => app.toggleReplay() : null, 'primary');
    this.button('replay-next','下一手',right,foot+31,step,45,app.ply<full?()=>jump(app.ply+1):null);
    if (this.bottom - foot > 115) this.text('点棋子跳到那一手 · 点手数回到开局',this.w/2,foot+101,12,
      {align:'center',color:palette.mute,width:this.w-30});
  }

  sheet() {
    const { app, w, height, bottom, ctx } = this;
    const { options, title } = app.menu;
    const inset = 12, fullWidth = w - inset * 2;
    const head = title ? 57 : 21;
    const top = bottom - head - options.length * 49 - 58;
    this.buttons = [];
    this.grid = null;
    this.scrollView = null;
    ctx.fillStyle = 'rgba(22,46,36,.46)';
    ctx.fillRect(-this.left, 0, this.width, height);
    this.hit('sheet-backdrop', 0, 0, w, top, () => app.closeSheet());
    this.rect(inset, top, fullWidth, bottom - top, palette.raised, 19, palette.line);
    this.rect(w / 2 - 15, top + 10, 30, 3, '#a2b4a6', 2);
    if (app.menu.gameActions) {
      const x = inset + 14, width = fullWidth - 28;
      this.text(title, x + 3, top + 36, 21, { title: true, weight: 650 });
      const resign = options.indexOf('认输');
      const normal = options.map((_, i) => i).filter(i => i !== resign);
      normal.forEach((index, i) => {
        const y = top + head + i * 49;
        this.rect(x, y + 2, width, 44, app.pressed === 'sheet-' + index ? palette.tint : palette.surface, 9, palette.line);
        this.text(options[index], x + 14, y + 24, 15, { weight: 580 });
        this.icon('next', x + width - 15, y + 24, palette.mute);
        this.hit('sheet-' + index, x, y, width, 48, () => app.closeSheet(index));
      });
      const lastY = top + head + normal.length * 49;
      this.text('认输', x + 14, lastY + 25, 14, { color: '#984d39' });
      this.text('结束本局', x + width - 14, lastY + 25, 12, { color: palette.mute, align: 'right' });
      this.hit('sheet-' + resign, x, lastY, width, 46, () => app.closeSheet(resign));
      this.button('sheet-cancel', '继续下棋', x, bottom - 53, width, 44, () => app.closeSheet(), 'primary');
      return;
    }
    if (title) this.text(title, w / 2, top + 36, 18, { title: true, weight: 640, align: 'center', width: w - 65 });
    options.forEach((label, index) => {
      const y = top + head + index * 49;
      this.button('sheet-' + index, label, inset + 11, y, fullWidth - 22, 48,
        () => app.closeSheet(index), 'flat');
      this.line(inset + 16, y + 48, w - inset - 16, y + 48);
    });
    this.button('sheet-cancel', '取消', inset + 11, bottom - 53, fullWidth - 22, 44,
      () => app.closeSheet(), 'quiet');
  }

  render(app) {
    if (this.renderedRoom !== app.room.roomId) {
      this.fitted.clear();
      this.renderedRoom = app.room.roomId;
    }
    this.app = app;
    this.buttons = [];
    this.grid = null;
    this.scrollView = null;
    this.offset = 0;
    this.clipTop = 0;
    this.clipBottom = this.height;
    const ctx = this.ctx;
    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    ctx.fillStyle = palette.paper;
    ctx.fillRect(0, 0, this.width, this.height);
    ctx.save();
    ctx.translate(this.left, 0);
    const light = ctx.createLinearGradient(0, 0, this.w, this.height * .62);
    light.addColorStop(0, '#e3ebdf');
    light.addColorStop(1, palette.paper);
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, this.w, this.height);
    if (app.page === 'home') this.home();
    else if (app.page === 'archive') this.archive();
    else if (app.page === 'game') this.game();
    else if (app.page === 'modes') this.modes();
    else if (app.page === 'computer') this.computer();
    else if (app.page === 'settings') this.settings();
    else if (app.page === 'pair') this.pair();
    else if (letterUI.pages[app.page]) letterUI.pages[app.page](this, app.letters);
    else if (togetherUI.pages[app.page]) togetherUI.pages[app.page](this, app.together);
    else this.record();
    if (app.menu) this.sheet();
    ctx.restore();
  }
}

function dateLabel(time) {
  const date = new Date(time + 8 * 3600000);
  return (date.getUTCMonth() + 1) + '月' + date.getUTCDate() + '日';
}

module.exports = { CanvasView };
