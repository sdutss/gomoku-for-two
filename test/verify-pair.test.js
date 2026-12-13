'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

const project = path.resolve(__dirname, '..');
const source = path.join(project, 'cloudfunctions/pair');

function verify(...args) {
  const result = spawnSync(process.execPath, [path.join(project, 'scripts/verify-pair.cjs'), ...args], {
    encoding: 'utf8',
  });
  assert.ifError(result.error);
  return { code: result.status, output: result.stdout + result.stderr };
}

function copy(t) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'gomoku-verify-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const incoming = path.join(temp, '下载的 pair');
  fs.cpSync(source, incoming, { recursive: true, filter: (item) => path.basename(item) !== 'node_modules' });
  return incoming;
}

test('pair 校验区分本地自检和独立副本，忽略依赖与系统元数据', (t) => {
  const self = verify();
  assert.equal(self.code, 0);
  assert.match(self.output, /仅检查了本地/);
  assert.match(self.output, /[a-f0-9]{64}/);
  assert.notEqual(verify(source).code, 0);
  const dir = copy(t);
  fs.mkdirSync(path.join(dir, 'node_modules'));
  fs.writeFileSync(path.join(dir, '.DS_Store'), '');
  const same = verify(dir);
  assert.equal(same.code, 0);
  assert.match(same.output, /独立副本.*一致/);
});

test('pair 校验列出变化、缺失及多余文件，不运行下载下来的脚本', (t) => {
  const dir = copy(t);
  const marker = path.join(dir, 'should-not-exist');
  fs.writeFileSync(path.join(dir, 'index.js'), "require('node:fs').writeFileSync(" + JSON.stringify(marker) + ", '')");
  fs.unlinkSync(path.join(dir, 'room-v4.js'));
  fs.writeFileSync(path.join(dir, 'extra.json'), '{}');
  const mismatch = verify(dir);
  assert.equal(mismatch.code, 1);
  assert.match(mismatch.output, /index\.js/);
  assert.match(mismatch.output, /room-v4\.js/);
  assert.match(mismatch.output, /1 个额外文件/);
  assert.equal(fs.existsSync(marker), false);
});

test('误选目录时给出操作提示，不输出 Node 调用栈', (t) => {
  for (const dir of [source, path.join(copy(t), '不存在')]) {
    const result = verify(dir);
    assert.equal(result.code, 1);
    assert.match(result.output, /独立.*目录/);
    assert.doesNotMatch(result.output, /node:internal|AssertionError/);
  }
});
