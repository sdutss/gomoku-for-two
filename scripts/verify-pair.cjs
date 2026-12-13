'use strict';

// Compare a separate WeChat DevTools download without running it.
const path = require('node:path');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const source = path.join(root, 'cloudfunctions/pair');
const app = path.join(root, 'minigame/js/room');
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const hash = (base, file) => sha256(fs.readFileSync(path.join(base, file)));
const files = (dir) => fs.readdirSync(dir).filter((f) => !['.DS_Store', 'node_modules'].includes(f)).sort();

function checkLocal() {
  const listed = files(source);
  for (const name of ['index.js', 'package.json', 'room-v4.js']) {
    if (!listed.includes(name)) throw Error('本地 pair 缺少 ' + name);
  }
  for (const file of listed) {
    if (!fs.lstatSync(path.join(source, file)).isFile() || !/^[a-z0-9-]+\.(js|json)$/.test(file)) {
      throw Error('本地 pair 含意外的目录、链接或非源码文件，请先检查部署目录。');
    }
  }
  for (const file of ['room-rules.js', 'together-rules.js', 'letter-rules.js']) {
    if (hash(source, file) !== hash(app, file === 'room-rules.js' ? 'rules.js' : file)) {
      throw Error(file + ' 客户端与云函数不一致。');
    }
  }
  const fingerprint = sha256(listed.map((f) => f + ':' + hash(source, f)).join('\n'));
  console.log('三组规则一致。本地 pair 共 ' + listed.length + ' 个文件，SHA-256 为 ' + fingerprint);
  return listed;
}

function compare(listed, directory) {
  const incoming = fs.realpathSync(directory);
  if (incoming === fs.realpathSync(source) || !fs.statSync(incoming).isDirectory()) {
    throw Error('请传入独立下载的 pair 目录，不能与本地部署目录相同。');
  }
  const received = files(incoming);
  const diff = listed.filter(
    (f) =>
      !received.includes(f) ||
      !fs.lstatSync(path.join(incoming, f)).isFile() ||
      hash(incoming, f) !== hash(source, f)
  );
  const extra = received.filter((f) => !listed.includes(f));
  if (diff.length || extra.length) {
    if (diff.length) console.error('与本地版本不同或缺少的文件为 ' + diff.join('、') + '。');
    if (extra.length) console.error('下载目录另有 ' + extra.length + ' 个额外文件。');
    process.exitCode = 1;
  } else {
    console.log('独立副本与本地源码和配置逐个文件完全一致。');
  }
}

try {
  if (process.argv.length > 3) throw Error('只接受一个下载目录，请把含空格的路径放在引号中。');
  const listed = checkLocal();
  if (process.argv.length === 3) compare(listed, process.argv[2]);
  else console.log('仅检查了本地。要核对云端副本，请传入微信开发者工具下载的 pair 源码目录。');
} catch (error) {
  console.error(error.code ? '无法读取文件。请检查本地源码与独立下载的 pair 目录路径和权限。' : error.message);
  process.exitCode = 1;
}
