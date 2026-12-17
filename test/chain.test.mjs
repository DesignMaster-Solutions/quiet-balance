import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { OPERATORS, assign, format, parseAddresses, balances, payment, within } from '../src/chain.js';

const A = ['0x8894E0a0c962CB723c1976a4421c95949bE2D4E3', '0xF977814e90dA44bFA03b6295A0616a897441aceC', '0x28C6c06298d514Db089934071355E5743bf21d60', '0x5a52E96BAcdaBb82fd05763E25335261B270Efcb', '0xcA11bde05977b3631167028862bE2a173976CA11'];

test('no operator ever sees two of your addresses', () => {
  for (let i = 0; i < 300; i++) {
    const plan = assign(A);
    assert.equal(new Set(plan.map((p) => p.operator.id)).size, A.length);
    assert.deepEqual(plan.map((p) => p.address).sort(), [...A].sort());
  }
});

test('asking again keeps the same operator, and a new address gets an unused one', () => {
  for (let i = 0; i < 300; i++) {
    const known = new Map();
    const first = new Map(assign(A.slice(0, 3), known).map((p) => [p.address, p.operator.id]));
    const second = assign(A, known);
    for (const p of second) if (first.has(p.address)) assert.equal(p.operator.id, first.get(p.address));
    assert.equal(new Set(second.map((p) => p.operator.id)).size, A.length);
  }
});

test('an address removed from the list still counts for the operator that saw it', () => {
  const known = new Map();
  assign(A, known);
  assert.throws(() => assign(['0x0000000000000000000000000000000000000001'], known), /Only 0 of the 5/);
});

test('more addresses than operators is refused, not doubled up', () => {
  const six = [...A, '0x0000000000000000000000000000000000000001'].join('\n');
  assert.throws(() => parseAddresses(six), /Up to 5/);
});

test('a private key is refused and never echoed', () => {
  const key = '0x' + 'ab'.repeat(32);
  assert.throws(() => parseAddresses(key), (e) => /private key/.test(e.message) && !e.message.includes('abab'));
});

test('a failed read is "not read", never zero', () => {
  assert.equal(format(null), 'not read');
  assert.equal(format(0n), '0.0000');
  assert.equal(format(1n), '<0.0001');
  assert.equal(format(5362483670344025058141n), '5,362.4836');
});

test('an RPC error or HTTP error is an error, not an empty wallet', async () => {
  const answer = (status, body) => async () => new Response(JSON.stringify(body), { status });
  await assert.rejects(balances(answer(429, {}), 'https://x', A[0]), /429/);
  await assert.rejects(balances(answer(200, { error: { message: 'rate limit' } }), 'https://x', A[0]), /rate limit/);
  assert.deepEqual(await payment(answer(200, { result: null }), 'https://x', '0x' + '1'.repeat(64)), { state: 'unknown' });
});

test('the page policy leaves no direct path to any RPC operator', () => {
  const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  const connect = csp.split(';').find((d) => d.trim().startsWith('connect-src'));
  assert.ok(!/\shttps:(\s|$)|\*/.test(connect), 'connect-src must not allow every host');
  for (const o of OPERATORS) assert.ok(!connect.includes(new URL(o.url).hostname), `${o.name} is reachable directly`);
});

test('a dropped connection is retried once, at the same operator only', async () => {
  const urls = [];
  const drops = (n) => async (url) => { urls.push(url); if (urls.length <= n) throw new Error('operation was canceled'); return new Response('{"result":null}'); };
  assert.deepEqual(await payment(drops(1), 'https://x', '0x' + '1'.repeat(64)), { state: 'unknown' });
  assert.deepEqual(urls, ['https://x', 'https://x']);
  urls.length = 0;
  await assert.rejects(payment(drops(9), 'https://x', '0x' + '1'.repeat(64)), /canceled/);
  assert.equal(urls.length, 2);
});

test('opening the tunnel gives up out loud, and a fast answer passes through', async () => {
  await assert.rejects(within(10, new Promise(() => {}), 'no exit'), /no exit/);
  assert.equal(await within(1000, Promise.resolve('open'), 'no exit'), 'open');
});
