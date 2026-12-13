'use strict';
// Leave ordinary small saves on the original key. Archive fields can grow
// independently, so reusing their pages keeps a move from rewriting the diary.
const archives = ['records', 'pending', 'duets', 'playDiary', 'boxes', 'bridges'];
const inline = 32000,
  chunk = 160000;
class LocalStore {
  constructor(platform, key) {
    this.platform = platform;
    this.key = key;
    this.pages = {};
    this.values = {};
    this.readFailed = false;
  }
  page(field, bank, index) {
    return [this.key, field, bank, index].join('.');
  }
  load() {
    try {
      const saved = { ...this.platform.getStorageSync(this.key) };
      this.pages = saved.archivePages || {};
      delete saved.archivePages;
      for (const field of archives) {
        const ref = this.pages[field];
        if (!ref) continue;
        if (![0, 1].includes(ref.bank) || !Number.isInteger(ref.parts) || ref.parts < 1 || ref.parts > 100)
          throw Error('invalid page count');
        let json = '';
        for (let n = 0; n < ref.parts; n++) {
          const value = this.platform.getStorageSync(this.page(field, ref.bank, n));
          if (typeof value !== 'string' || !value) throw Error('missing page');
          json += value;
        }
        if (json.length !== ref.length) throw Error('incomplete save');
        saved[field] = JSON.parse(json);
        this.values[field] = saved[field];
      }
      return saved;
    } catch (_) {
      this.readFailed = true;
      return {};
    }
  }
  cleanup(keys) {
    if (!this.platform.removeStorageSync) return;
    for (const key of keys) {
      try {
        this.platform.removeStorageSync(key);
      } catch (_) {
        /* Inactive pages are safe to overwrite later. */
      }
    }
  }
  save(next) {
    if (this.readFailed) throw Error('暂时读不到本机进度，请重开小游戏');
    const head = { ...next },
      pages = {},
      created = [],
      retired = [];
    try {
      for (const field of archives) {
        const old = this.pages[field],
          items = next[field];
        if (old && items === this.values[field]) {
          pages[field] = old;
          delete head[field];
          continue;
        }
        const text = items && JSON.stringify(items);
        if (text && text.length > inline) {
          const bank = old ? 1 - old.bank : 0;
          let parts = 0;
          for (let start = 0; start < text.length;) {
            let end = Math.min(text.length, start + chunk);
            // Avoid splitting emoji between WeChat string values.
            const last = text.charCodeAt(end - 1);
            if (last >= 0xd800 && last <= 0xdbff && end < text.length) end--;
            const key = this.page(field, bank, parts++);
            this.platform.setStorageSync(key, text.slice(start, end));
            created.push(key);
            start = end;
          }
          delete head[field];
          pages[field] = { bank, parts, length: text.length };
        }
        if (old) for (let i = 0; i < old.parts; i++) retired.push(this.page(field, old.bank, i));
      }
      // Commit the new index last. A failed write leaves the previous one intact.
      if (Object.keys(pages).length) head.archivePages = pages;
      this.platform.setStorageSync(this.key, head);
    } catch (e) {
      this.cleanup(created);
      throw e;
    }
    this.pages = pages;
    for (const field of archives) this.values[field] = next[field];
    this.cleanup(retired);
  }
}
module.exports = { LocalStore };
