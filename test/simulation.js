'use strict';
// Only the SDK boundary is simulated. The same transaction entry point and
// serialized room data are exercised by the browser preview and by node:test.
function memoryDatabase() {
  const docs = new Map();
  let queue = Promise.resolve();
  async function transact(run) {
    const pending = new Map();
    const result = await run({
      collection(name) {
        if (name !== 'duo') throw Error('unexpected collection');
        return {
          doc(id) {
            return {
              async get() {
                const payload = pending.get(id) || docs.get(id);
                if (!payload) throw Error('document does not exist');
                return { data: { payload } };
              },
              async set({ data }) {
                if (typeof data.payload !== 'string') throw Error('missing payload');
                pending.set(id, data.payload);
              },
            };
          },
        };
      },
    });
    for (const [id, data] of pending) docs.set(id, data);
    return result;
  }
  return {
    runTransaction(run) {
      const result = queue.then(() => transact(run));
      queue = result.catch(() => {});
      return result;
    },
  };
}
module.exports = { memoryDatabase };
