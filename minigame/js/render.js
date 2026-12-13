const canvas = wx.createCanvas();
const ctx = canvas.getContext('2d');
const colors = { paper: '#f7f6f0', ink: '#293d35', muted: '#899087', green: '#244d41', red: '#ad6857', line: '#e4e7de' };

class Renderer {
  constructor() {
    this.ctx = ctx;
    this.canvas = canvas;
    this.buttons = [];
    this.images = {};
    this.resize();
    ['bear', 'rabbit'].forEach(name => {
      const image = wx.createImage();
      image.onload = () => { this.images[name] = image; this.onReady && this.onReady(); };
      image.src = 'images/' + name + '.jpg';
    });
    try {
      this.font = wx.loadFont('images/title.ttf');
      this.bodyFont = wx.loadFont('images/body.ttf');
    } catch (_) { this.font = ''; this.bodyFont = ''; }
  }

  resize() {
    const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
    const safe = info.safeArea || { top: 20, bottom: info.windowHeight - 20 };
    let top = safe.top + 44;
    if (wx.getMenuButtonBoundingClientRect) {
      const menu = wx.getMenuButtonBoundingClientRect();
      if (menu.bottom) top = Math.max(top, menu.bottom + 12);
    }
    const width = info.windowWidth || info.screenWidth;
    const height = info.windowHeight || info.screenHeight;
    const bottom = Math.max(16, height - safe.bottom);
    this.scale = Math.min(width / 375, (height - top - bottom) / 700);
    this.x = (width - 375 * this.scale) / 2;
    this.y = top;
    this.width = width;
    this.height = height;
    const ratio = info.pixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.frozen = null;
  }

  text(value, x, y, size = 14, color = colors.ink, align = 'left', brush = false) {
    const ctx = this.ctx;
    ctx.fillStyle = color;
    const family = brush ? this.font : this.bodyFont;
    ctx.font = `${size}px ${family ? '"' + family + '",' : ''}sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillText(String(value), x, y);
  }

  box(x, y, w, h, fill = colors.paper, stroke = colors.line, r = 12) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
  }

  button(label, x, y, w, h, action, primary = false, enabled = true) {
    ctx.save();
    ctx.globalAlpha = enabled ? 1 : .48;
    this.box(x, y, w, h, primary ? colors.green : '#ffffff', primary ? null : colors.line, h / 2);
    this.text(label, x + w / 2, y + h / 2, 15, primary ? '#fff9ef' : colors.ink, 'center');
    ctx.restore();
    if (enabled) this.buttons.push({ x, y, w, h, action });
  }

  photo(name, x, y, w, h, radius = 8) {
    this.box(x, y, w, h, '#ece2d3', null, radius);
    const image = this.images[name];
    if (!image) return;
    ctx.save();
    ctx.clip();
    const scale = Math.max(w / image.width, h / image.height);
    ctx.drawImage(image, x + (w - image.width * scale) / 2, y + (h - image.height * scale) / 2,
      image.width * scale, image.height * scale);
    ctx.restore();
  }

  stone(x, y, color, radius, alpha = 1, growth = 1) {
    ctx.save();
    ctx.globalAlpha = alpha;
    const r = radius * growth;
    const gradient = ctx.createRadialGradient(x - r * .4, y - r * .45, 0, x, y, r);
    gradient.addColorStop(0, color === 1 ? '#555555' : '#ffffff');
    gradient.addColorStop(color === 1 ? .5 : .6, color === 1 ? '#222222' : '#f0ece4');
    gradient.addColorStop(1, color === 1 ? '#0a0a0a' : '#d4cfc4');
    ctx.shadowColor = 'rgba(65,43,21,.24)';
    ctx.shadowBlur = 3;
    ctx.shadowOffsetY = 2;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = gradient; ctx.fill();
    ctx.restore();
  }

  begin(showBrand = true) {
    this.buttons = [];
    ctx.fillStyle = colors.paper;
    ctx.fillRect(0, 0, this.width, this.height);
    // The native menu occupies the top safe area, outside this design viewport.
    if (showBrand) this.text('五子有你', this.width / 2, this.y - 17, 13, colors.ink, 'center');
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.scale(this.scale, this.scale);
  }

  end() { ctx.restore(); }

  freeze() {
    this.frozen = wx.createCanvas();
    this.frozen.width = canvas.width;
    this.frozen.height = canvas.height;
    this.frozen.getContext('2d').drawImage(canvas, 0, 0);
  }

  backdrop() {
    this.buttons = [];
    ctx.drawImage(this.frozen, 0, 0, this.width, this.height);
    ctx.fillStyle = 'rgba(48,39,30,.36)';
    ctx.fillRect(0, 0, this.width, this.height);
    ctx.save(); ctx.translate(this.x, this.y); ctx.scale(this.scale, this.scale);
  }

  touch(point) {
    return { x: (point.clientX - this.x) / this.scale, y: (point.clientY - this.y) / this.scale };
  }
}
module.exports = { Renderer, colors };
