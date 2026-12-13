'use strict';
// Deterministic work counts. The mock Canvas records calls, not GPU/display time.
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
(async () => {
  await run();
  const results = [];
  for (let i = 0; i < 7; i++) results.push(await run());
  console.log(process.version, results.sort((a,b) => a.dragMs - b.dragMs)[3]);
})();
