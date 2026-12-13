'use strict';

// Offline setup for Node tests and WeChat DevTools. Never replace a developer's configuration.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const local = (file) => path.join(root, file);
const project = 'project.config.json';
const overrides = 'project.private.config.json';
const cloud = 'minigame/js/config.js';
const templates = [
  ['config/project.config.example.json', project],
  ['config/cloud.example.js', cloud],
];

function problem(message) {
  console.error(message);
  process.exitCode = 1;
}

function setup() {
  let created = false;
  for (const [source, destination] of templates) {
    const target = local(destination);
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(local(source), target, fs.constants.COPYFILE_EXCL);
      console.log('已生成 ' + destination);
      created = true;
    } catch (error) {
      if (error.code === 'EEXIST' && fs.lstatSync(target).isFile()) continue;
      problem('无法创建 ' + destination + '，请检查模板、文件类型和写入权限。');
    }
  }
  if (created) console.log('离线测试可直接运行。联网前请填写 appid 和 env，再运行 npm run check:config。');
}

function readProject(file) {
  try {
    const value = JSON.parse(fs.readFileSync(local(file), 'utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {
    // A parser error can include part of the local configuration.
  }
  problem('无法读取 ' + file + '，请检查 JSON 格式或运行 npm run setup 补齐缺少的文件。');
  return {};
}

function check() {
  const config = readProject(project);
  const privateConfig = fs.existsSync(local(overrides)) ? readProject(overrides) : {};
  const effective = { ...config, ...privateConfig };
  if (!/^wx[a-zA-Z0-9]{16}$/.test(effective.appid || '')) {
    problem('请在 project.config.json 中填写小游戏的 appid，并检查本机覆盖设置。');
  }
  for (const [name, expected] of Object.entries({
    compileType: 'game',
    miniprogramRoot: 'minigame/',
    cloudfunctionRoot: 'cloudfunctions/',
  })) {
    if (effective[name] !== expected) problem('请核对工程配置，' + name + ' 应为 ' + expected);
  }
  try {
    const { env } = require(local(cloud));
    if (typeof env !== 'string' || env === 'YOUR_CLOUDBASE_ENV_ID' || !/^[a-z0-9_-]+$/i.test(env)) {
      problem('请在 ' + cloud + ' 填写云环境 ID（env）。');
    }
  } catch {
    problem('无法读取 ' + cloud + '，请检查配置或运行 npm run setup 补齐缺少的文件。');
  }
  if (!process.exitCode) console.log('本机配置格式检查通过。未连接微信或核验云环境归属。');
}

const options = process.argv.slice(2);
if (!options.length) setup();
else if (options.length === 1 && options[0] === '--check') check();
else problem('用法为 node scripts/setup.cjs [--check]');
