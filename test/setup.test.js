'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function checkout(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gomoku-setup-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = (name) => path.join(root, name);
  for (const name of ['scripts/setup.cjs', 'config/project.config.example.json', 'config/cloud.example.js']) {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.copyFileSync(path.join(__dirname, '..', name), file(name));
  }
  function run(...args) {
    const result = spawnSync(process.execPath, [file('scripts/setup.cjs'), ...args], {
      cwd: root,
      encoding: 'utf8',
    });
    assert.ifError(result.error);
    return { code: result.status, output: result.stdout + result.stderr };
  }
  return { file, run, project: file('project.config.json'), cloud: file('minigame/js/config.js') };
}

test('只读核对不会生成配置，初始化使用占位符，缺少真实标识时拒绝通过', (t) => {
  const { run, project, cloud, file } = checkout(t);
  assert.equal(run('--check').code, 1);
  assert.equal(run('--unknown').code, 1);
  assert.equal(fs.existsSync(project), false);
  assert.equal(fs.existsSync(cloud), false);
  assert.equal(run().code, 0);
  assert.deepEqual(fs.readFileSync(project), fs.readFileSync(file('config/project.config.example.json')));
  assert.deepEqual(fs.readFileSync(cloud), fs.readFileSync(file('config/cloud.example.js')));
  const incomplete = run('--check');
  assert.equal(incomplete.code, 1);
  assert.match(incomplete.output, /appid/i);
  assert.match(incomplete.output, /env/);
});

test('只补缺少的文件，连续初始化保留已有的 AppID、云环境与个人设置', (t) => {
  const { run, project, cloud, file } = checkout(t);
  const config = JSON.parse(fs.readFileSync(file('config/project.config.example.json'), 'utf8'));
  config.appid = 'wx' + '0'.repeat(16);
  config.projectname = '本机项目';
  const original = JSON.stringify(config, null, 4);
  fs.writeFileSync(project, original);
  assert.equal(run().code, 0);
  const saved = "module.exports = { env: 'test-only-7' };\n";
  fs.writeFileSync(cloud, saved);
  assert.equal(run().code, 0);
  assert.equal(fs.readFileSync(project, 'utf8'), original);
  assert.equal(fs.readFileSync(cloud, 'utf8'), saved);
  assert.equal(run('--check').code, 0);
  fs.writeFileSync(project, JSON.stringify({ ...config, cloudfunctionRoot: 'wrong/' }));
  assert.equal(run('--check').code, 1);
  fs.writeFileSync(project, original);
  fs.writeFileSync(file('project.private.config.json'), JSON.stringify({ compileType: 'miniprogram' }));
  assert.equal(run('--check').code, 1);
});

test('损坏的本地配置只报告文件名，不在输出中回显内容', (t) => {
  const { run, project, cloud } = checkout(t);
  assert.equal(run().code, 0);
  fs.writeFileSync(project, 'invalid-local-value');
  fs.writeFileSync(cloud, "throw new Error('invalid-local-value');");
  const result = run('--check');
  assert.equal(result.code, 1);
  assert.match(result.output, /project.config.json/);
  assert.match(result.output, /minigame\/js\/config.js/);
  assert.doesNotMatch(result.output, /invalid-local-value/);
});
