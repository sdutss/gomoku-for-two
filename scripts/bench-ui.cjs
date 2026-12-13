'use strict';
// Always use the same test driver, simulation and inputs on both sides.
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const baseline = process.argv.includes('--baseline');
if (baseline) {
  const { registerHooks } = require('node:module');
  const { fileURLToPath } = require('node:url');
  const { execFileSync } = require('node:child_process');
  const prefix = path.join(root, 'minigame/js/room') + path.sep;
  registerHooks({
    load(url, context, next) {
      const file = url.startsWith('file:') && fileURLToPath(url);
      if (!file || !file.startsWith(prefix) || !file.endsWith('.js')) return next(url, context);
      const rel = path.relative(root, file).split(path.sep).join('/');
      const source = execFileSync('git', ['show', '7123b59:' + rel], { cwd: root, encoding: 'utf8' });
      return { format: 'commonjs', source, shortCircuit: true };
    }
  });
}

const { phones } = require('../test/phones');
const { performance } = require('node:perf_hooks');
async function run() {
  const cleanup = [];
  const [phone] = await phones({after: fn => cleanup.push(fn)}, 1, [390,844]);
  const { app, events } = phone;
  const v = app.view;
  let paints = 0, measures = 0;
  const render = v.render.bind(v), measure = v.ctx.measureText.bind(v.ctx);
  v.render = (...args) => { paints++; return render(...args); };
  v.ctx.measureText = text => { measures++; return measure(text); };
  try {
    await app.refresh();
    paints = 0;
    for (let i = 0; i < 100; i++) await app.refresh();
    const idle = paints;
    app.startLocal('slow');
    events.TouchStart({touches:[phone.cell('H8')]});
    const point = phone.cell('I8');
    paints = 0;
    const start = performance.now();
    for (let i = 0; i < 1000; i++)
      events.TouchMove({touches:[{x:point.x + (i % 5) - 2, y:point.y}]});
    const dragMs = performance.now() - start, drag = paints;
    events.TouchCancel();
    measures = 0;
    for (let i = 0; i < 1000; i++) v.text('等另一半确认配对，一起下棋', 0, 0, 14, {width:84});
    return {idle, drag, measures, dragMs};
  } finally { for (const fn of cleanup) fn(); }
}

// Optional CPU raster measurement. Keep native dependencies out of the game.
async function raster() {
  const canvas = require('@napi-rs/canvas');
  const cleanup = [];
  const assets = path.join(root, 'minigame/images');
  canvas.GlobalFonts.registerFromPath(path.join(assets, 'title.ttf'), 'Title');
  if (process.env.BENCH_FONT) canvas.GlobalFonts.registerFromPath(process.env.BENCH_FONT, 'PingFang SC');
  try {
    const [phone] = await phones({ after: fn => cleanup.push(fn) }, 1, [390, 844], [], {
      createCanvas: () => canvas.createCanvas(1, 1),
      loadFont: () => 'Title',
      getWindowInfo: () => ({
        windowWidth: 390, windowHeight: 844, safeArea: { top: 47, bottom: 810 }, pixelRatio: 1
      }),
      getMenuButtonBoundingClientRect: () => ({ bottom: 84 })
    });
    const { app, events } = phone;
    const v = app.view;
    v.art = {};
    for (const key of ['plum', 'vase', 'celadon-table', 'lakeside', 'bear', 'rabbit']) {
      const ext = ['lakeside', 'bear', 'rabbit'].includes(key) ? '.jpg' : '.png';
      const image = await canvas.loadImage(path.join(assets, key + ext));
      if (key === 'bear' || key === 'rabbit') v.portraits.push(image);
      else v.art[key] = image;
    }
    app.startLocal('slow');
    for (const i of [112, 113, 98, 127, 96, 128]) {
      app.tapBoard(i);
      await app.tapBoard(i);
    }
    const samples = [];
    for (let i = 0; i < 120; i++) {
      const point = phone.cell(i % 2 ? 'D5' : 'F5');
      const start = performance.now();
      events.TouchStart({ touches: [point] });
      v.ctx.getImageData(0, 0, 1, 1);
      if (i >= 20) samples.push(performance.now() - start);
      events.TouchCancel();
    }
    samples.sort((a, b) => a - b);
    return { n: samples.length, medianMs: samples[49], p95Ms: samples[94], maxMs: samples[99] };
  } finally {
    for (const fn of cleanup) fn();
  }
}

(async () => {
  console.log(process.version, baseline ? '7123b59' : 'working tree');
  if (process.argv.includes('--raster')) return console.log(await raster());
  await run();
  const results = [];
  for (let i = 0; i < 7; i++) results.push(await run());
  console.log(results.sort((a, b) => a.dragMs - b.dragMs)[3]);
})();
