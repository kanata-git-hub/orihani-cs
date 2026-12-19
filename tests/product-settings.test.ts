import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { productSettingsEndpoint } from '../productSettings.ts';

test('products are admin-only, versioned and isolated from user records', async () => {
  const app = express();
  let reads = 0;
  let writes = 0;
  const item = { name: '예시가', purpose: '테스트 문구', legacyNames: ['예시나'] };
  const saved = { products: [item], version: '2026-01-01T00:00:00.123Z' };
  app.use('/settings', productSettingsEndpoint((req, res, next) => {
    res.locals.isDirectorAccount = true;
    res.locals.isOwner = req.headers.authorization === 'test-owner';
    next();
  }, {
    async read() { reads++; return saved; },
    async save(data) {
      writes++;
      if (data.version !== saved.version) throw new Error('CONFLICT');
      assert.deepEqual(data, saved);
      return saved;
    },
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const url = 'http://127.0.0.1:' + (server.address() as any).port + '/settings';
  const send = (body?: unknown, authorization = 'test-owner') => fetch(url, {
    method: body ? 'PUT' : 'GET', headers: { authorization, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  try {
    for (const body of [undefined, saved]) assert.equal((await send(body, 'other')).status, 403);
    assert.equal(reads, 0);
    const result = await send();
    assert.match(result.headers.get('cache-control') ?? '', /no-store/);
    assert.deepEqual(await result.json(), saved);
    for (const products of [[], [item, item], [{ ...item, purpose: 'a\nb' }], [{ ...item, legacyNames: [item.name] }]]) {
      assert.equal((await send({ products, version: '' })).status, 400);
    }
    assert.equal((await send({ ...saved, version: '&bad' })).status, 400);
    assert.equal(writes, 0);
    assert.equal((await send({ ...saved, version: '' })).status, 409);
    assert.deepEqual(await (await send({ ...saved, role: 'ignored', products: [{ ...item, email: 'ignored' }] })).json(), saved);
    assert.equal(writes, 2);
  } finally { server.close(); }
});
