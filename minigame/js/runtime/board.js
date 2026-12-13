// Adapted for WeChat Canvas from open-gomoku Board.tsx.
// Copyright (c) 2026 open-gomoku Contributors. MIT, see OPEN-SOURCE-NOTICES.txt.
const SIZE = 15;
const PAD = 24;
const TOTAL = 351;
const CELL = (TOTAL - PAD * 2) / (SIZE - 1);
const gridLines = Array.from({ length: SIZE }, (_, i) => PAD + i * CELL);
const starPoints = [[3, 3], [11, 3], [7, 7], [3, 11], [11, 11]];

function drawSurface(r, x, y, total = TOTAL, theme = 'wood') {
  const ctx = r.ctx;
  const scale = total / TOTAL;
  ctx.save();ctx.translate(x, y);ctx.scale(scale, scale);
  ctx.shadowColor = 'rgba(45,65,51,.10)';ctx.shadowBlur = 16;ctx.shadowOffsetY = 8;
  r.box(0, 0, TOTAL, TOTAL, theme === 'sage' ? '#dce3d6' : '#e7dac0', null, 14);
  ctx.shadowColor = 'transparent';
  const wood = ctx.createLinearGradient(0, 0, TOTAL, TOTAL);
  wood.addColorStop(0, theme === 'sage' ? '#f2f3e9' : '#f0e6d1');
  wood.addColorStop(.6, theme === 'sage' ? '#e8eddf' : '#e9dcc2');
  wood.addColorStop(1, theme === 'sage' ? '#eff1e5' : '#f2e7d2');
  r.box(4, 4, TOTAL - 8, TOTAL - 8, wood, theme === 'sage' ? '#c5cfbc' : '#d4c3a3', 11);
  ctx.save();ctx.globalAlpha = .07;ctx.strokeStyle = '#9d885c';ctx.lineWidth = .5;
  for (let row = 8; row < TOTAL - 5; row += 4) {
    ctx.beginPath();ctx.moveTo(8, row);ctx.lineTo(TOTAL - 8, row + 1);ctx.stroke();
  }
  ctx.restore();
  ctx.strokeStyle = '#8b937e';ctx.lineWidth = .65;
  gridLines.forEach(pos => {
    ctx.beginPath();ctx.moveTo(PAD, pos);ctx.lineTo(TOTAL - PAD, pos);ctx.stroke();
    ctx.beginPath();ctx.moveTo(pos, PAD);ctx.lineTo(pos, TOTAL - PAD);ctx.stroke();
  });
  starPoints.forEach(([col, row]) => {
    ctx.beginPath();ctx.arc(PAD + col * CELL, PAD + row * CELL, 2.1, 0, Math.PI * 2);
    ctx.fillStyle = '#73806b';ctx.fill();
  });
  for (let i = 0; i < SIZE; i++) {
    r.text('ABCDEFGHIJKLMNO'[i], PAD + i * CELL, TOTAL - 10, 7, '#8a8f7b', 'center');
    r.text(15 - i, 10, PAD + i * CELL, 7, '#8a8f7b', 'center');
  }
  ctx.restore();
}

function surface(r, x, y, total = TOTAL, theme = 'wood') {
  // The grid and coordinates never change during a move. Cache them per theme.
  r.boardCaches = r.boardCaches || {};
  if (!r.boardCaches[theme]) {
    const canvas = wx.createCanvas();
    canvas.width = (TOTAL + 32) * 3;
    canvas.height = (TOTAL + 32) * 3;
    const layer = Object.create(r);
    layer.ctx = canvas.getContext('2d');
    layer.ctx.scale(3, 3);
    drawSurface(layer, 16, 16, TOTAL, theme);
    r.boardCaches[theme] = canvas;
  }
  const scale = total / TOTAL;
  r.ctx.drawImage(r.boardCaches[theme], x - 16 * scale, y - 16 * scale, (TOTAL + 32) * scale, (TOTAL + 32) * scale);
}

function stones(app, r, cells, x, y, replay) {
  const ctx = r.ctx;
  const g = replay ? app.record : app.bus.state.g;
  let last = g.last;
  if (replay) {
    const event = g.events[app.step - 1];
    last = event && event.delta.length ? event.delta[0][0] : -1;
  }
  cells.forEach((color, i) => {
    if (!color) return;
    const elapsed = Date.now() - app.placedAt;
    const progress = Math.min(1, elapsed / 220);
    const growth = !replay && i === last ? 1 - Math.pow(1 - progress, 3) * .3 : 1;
    const px = x + PAD + i % SIZE * CELL;
    const py = y + PAD + Math.floor(i / SIZE) * CELL;
    r.stone(px, py, color, CELL * .43, 1, growth);
    if (i === last) {
      ctx.beginPath();ctx.arc(px, py, 2.3, 0, Math.PI * 2);
      ctx.fillStyle = color === 1 ? '#e9b7a7' : '#b15f50';ctx.fill();
    }
  });
  if ((!replay || app.step === g.events.length) && g.line.length) {
    const first = g.line[0], last = g.line[g.line.length - 1];
    const elapsed = Math.min(1, (Date.now() - app.winAt) / 450);
    const x1 = x + PAD + first % SIZE * CELL, y1 = y + PAD + Math.floor(first / SIZE) * CELL;
    const x2 = x + PAD + last % SIZE * CELL, y2 = y + PAD + Math.floor(last / SIZE) * CELL;
    ctx.beginPath();ctx.moveTo(x1, y1);ctx.lineTo(x1 + (x2 - x1) * elapsed, y1 + (y2 - y1) * elapsed);
    ctx.strokeStyle = '#cf8b79';ctx.lineWidth = 3;ctx.lineCap = 'round';ctx.stroke();
  }
  if (!replay && app.sel >= 0 && app.bus.state.phase === 'play') {
    const i = app.sel, px = x + PAD + i % SIZE * CELL, py = y + PAD + Math.floor(i / SIZE) * CELL;
    r.stone(px, py, g.black === g.turn ? 1 : 2, CELL * .43, .45 + .08 * Math.sin(Date.now() / 300));
    const size = CELL * .56, corner = 4;
    ctx.strokeStyle = '#ae6a58';ctx.lineWidth = 1.3;
    [-1, 1].forEach(dx => [-1, 1].forEach(dy => {
      ctx.beginPath();ctx.moveTo(px + dx * (size - corner), py + dy * size);
      ctx.lineTo(px + dx * size, py + dy * size);ctx.lineTo(px + dx * size, py + dy * (size - corner));ctx.stroke();
    }));
  }
}
module.exports = { surface, stones, PAD, CELL, SIZE, TOTAL };
