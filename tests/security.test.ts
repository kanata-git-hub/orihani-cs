import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { verifyAppUser, authenticatedApi } from '../serverSecurity.ts';

const token = 'synthetic-firebase-token-for-local-tests';
const account = { localId: 'user-one', email: 'member@example.test', emailVerified: true };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

test('rejects missing, invalid, disabled and unverified identities before access checks', async () => {
  let calls = 0;
  await assert.rejects(verifyAppUser(undefined, async () => { calls++; return reply({}); }), /AUTH_REQUIRED/);
  assert.equal(calls, 0);
  await assert.rejects(verifyAppUser(token, async () => reply({}, 400)), /AUTH_REQUIRED/);
  for (const change of [{ disabled: true }, { emailVerified: false }, { localId: null }]) {
    await assert.rejects(verifyAppUser(token, async () => reply({ users: [{ ...account, ...change }] })), /AUTH_REQUIRED/);
  }
});

test('enforces account revocation time after the provider has authenticated the token', async () => {
  const issue = (claims: object) => 'synthetic.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.validated-by-test';
  const verify = (jwt: string, validSince: unknown) => verifyAppUser(jwt, async url => String(url).includes('accounts:lookup')
    ? reply({ users: [{ ...account, validSince }] })
    : reply([{ document: { fields: { email: { stringValue: account.email } } } }]));
  await assert.rejects(verify(issue({ auth_time: 99, iat: 120 }), '100'), /AUTH_REQUIRED/);
  for (const t of [100, 101]) assert.equal((await verify(issue({ auth_time: t }), '100')).uid, account.localId);
  for (const claims of [{}, { auth_time: '105' }, { auth_time: -1 }, { auth_time: 101.5 }]) {
    await assert.rejects(verify(issue(claims), '100'), /AUTH_REQUIRED/);
  }
  for (const badSince of [null, '', 'broken', -1, 100.5, '9007199254740992']) {
    await assert.rejects(verify(issue({ auth_time: 102 }), badSince), /AUTH_REQUIRED/);
  }
  await assert.rejects(verify(token, '100'), /AUTH_REQUIRED/);
});

test('owner bypasses approval and existing auto-ID approved users retain access', async () => {
  const owner = await verifyAppUser(token, async () => reply({ users: [{ ...account, email: 'kanata840@gmail.com' }] }));
  assert.equal(owner.uid, 'user-one');
  const requests: string[] = [];
  const user = await verifyAppUser(token, async (url, options) => {
    requests.push(String(url));
    assert.equal(options?.redirect, 'error');
    if (String(url).includes('accounts:lookup')) return reply({ users: [account] });
    assert.equal((options!.headers as Record<string, string>).Authorization, `Bearer ${token}`);
    const query = JSON.parse(options!.body as string).structuredQuery;
    assert.deepEqual(query.from, [{ collectionId: 'approved_users' }]);
    assert.equal(query.where.fieldFilter.value.stringValue, account.email);
    return reply([{ document: { fields: { email: { stringValue: account.email }, role: { stringValue: 'user' } } } }]);
  });
  assert.equal(user.uid, 'user-one');
  assert.equal(requests.length, 2);
});

test('unapproved accounts fail closed and identity outages do not grant access', async () => {
  await assert.rejects(verifyAppUser(token, async () => reply({}, 503)), /AUTH_UNAVAILABLE/);
  for (const approvals of [[], [{ document: { fields: { email: { stringValue: 'someone-else@example.test' } } } }]]) {
    await assert.rejects(verifyAppUser(token, async url => String(url).includes('accounts:lookup') ? reply({ users: [account] }) : reply(approvals)), /APPROVAL_REQUIRED/);
  }
  await assert.rejects(verifyAppUser(token, async url => String(url).includes('accounts:lookup') ? reply({ users: [account] }) : reply({}, 503)), /AUTH_UNAVAILABLE/);
});

test('approval removal blocks the next paid request without requiring sign-out', async () => {
  let approved = true;
  let paidCalls = 0;
  let approvalLookups = 0;
  const app = express();
  app.use('/api', authenticatedApi(value => verifyAppUser(value, async url => {
    if (String(url).includes('accounts:lookup')) return reply({ users: [account] });
    approvalLookups++;
    return reply(approved ? [{ document: { fields: { email: { stringValue: account.email } } } }] : []);
  })));
  app.post('/api/generate', (_req, res) => { paidCalls++; res.json({ ok: true }); });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as any).port}/api/generate`;
  const call = () => fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
  try {
    assert.equal((await call()).status, 200);
    approved = false;
    assert.equal((await call()).status, 403);
    assert.equal(paidCalls, 1);
    assert.equal(approvalLookups, 2);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('real HTTP middleware blocks unauthenticated calls before body parsing and preserves authorized JSON', async () => {
  const app = express(); let paidCalls = 0;
  app.use('/api', authenticatedApi(async value => {
    if (value === 'bad') throw Error('AUTH_REQUIRED');
    if (value === 'unapproved') throw Error('APPROVAL_REQUIRED');
    if (value === 'offline') throw Error('AUTH_UNAVAILABLE');
    return { uid: 'user-one', email: account.email };
  }));
  app.use(express.json());
  app.post('/api/generate', (req, res) => { paidCalls++; res.json({ input: req.body, uid: res.locals.uid }); });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as any).port}/api/generate`;
  try {
    const missing = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{invalid-json' });
    assert.equal(missing.status, 401);
    for (const [value, expected] of [['bad', 401], ['unapproved', 403], ['offline', 503]] as const) {
      assert.equal((await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${value}` } })).status, expected);
    }
    assert.equal(paidCalls, 0);
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ prompt: '기존 프롬프트', image: 'unchanged' }) });
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { input: { prompt: '기존 프롬프트', image: 'unchanged' }, uid: 'user-one' });
    assert.equal(paidCalls, 1);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
