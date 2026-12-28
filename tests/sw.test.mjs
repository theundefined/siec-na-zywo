// Service worker: Cache API jest wspólne dla wszystkich stron z jednego originu (github.io),
// więc przy aktywacji wolno usuwać tylko własne stare wersje.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

test('activate usuwa tylko własne stare cache', async () => {
  const handlers = {};
  const deleted = [];
  vm.runInNewContext(readFileSync(new URL('../web/sw.js', import.meta.url), 'utf8'), {
    self: { addEventListener: (name, fn) => { handlers[name] = fn; }, clients: { claim() {} } },
    caches: {
      keys: async () => ['siec-na-zywo-v1', 'odliczarka-v1', 'dni-do-emerytury-v2', 'wzss-mapa-v1'],
      delete: async (key) => deleted.push(key),
    },
  });
  let done;
  handlers.activate({ waitUntil: (p) => { done = p; } });
  await done;
  assert.deepEqual(deleted, ['siec-na-zywo-v1']);
});
