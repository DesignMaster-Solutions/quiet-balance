import { OPERATORS, assign, balances, format, parseAddresses, payment, within } from './chain.js';
import report from '../report.json';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const short = (a) => `${a.slice(0, 8)}…${a.slice(-6)}`;
const known = new Map(); // address -> operator, for this session only
const seen = new Map(); // operator id -> address it was really sent
let exitIp = null;

const route = (text, state) => { $('route').textContent = text; $('route').dataset.state = state; };

// One tunnel per page. No fallback: if it fails, nothing is asked.
let tunnel;
function openTunnel() {
  tunnel ??= (async () => {
    route('Opening the mixnet, about 10 seconds', 'opening');
    const { setupMixTunnel, mixFetch } = await import('@nymproject/mix-fetch');
    await within(60_000, setupMixTunnel(), 'no exit answered in 60 seconds');
    route('Mixnet open', 'open');
    // Awaited, so the table never shows a wallet next to an address we did not measure.
    try {
      exitIp = (await (await mixFetch('https://api.ipify.org', { signal: AbortSignal.timeout(30_000) })).text()).trim();
      route(`Mixnet open, leaving from ${exitIp}`, 'open');
    } catch { // Only for display; reads still go through the tunnel. The library cannot change exits without a new page.
      route('Mixnet open, exit not confirmed. If the operators do not answer, reload the page for another exit', 'open');
    }
    return mixFetch;
  })().catch((e) => { tunnel = undefined; route('Mixnet closed', 'failed'); throw new Error(`The mixnet did not open, so nothing was sent. Reload the page to try again. Reason: ${e.message ?? e}`); });
  return tunnel;
}

function drawSaw() {
  $('saw').replaceChildren(...OPERATORS.map((o) => {
    const a = seen.get(o.id);
    return el('tr', { className: a ? 'asked' : '' }, el('th', { scope: 'row', textContent: o.name }),
      el('td', { textContent: a ? (exitIp ? `${exitIp} (Nym exit)` : 'A Nym exit, not yours') : 'None' }),
      el('td', { className: a ? 'mono' : '', textContent: a ? short(a) : 'None' }));
  }));
  $('usual').textContent = seen.size > 1
    ? `An ordinary wallet app would have sent your own IP address and these ${seen.size} wallets, together, to one server.`
    : 'An ordinary wallet app sends your own IP address and all of your wallets to one server.';
}

function postmark(operator) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 150 64'); svg.setAttribute('class', 'postmark'); svg.setAttribute('aria-hidden', 'true');
  const add = (tag, attrs, text) => { const n = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); if (text) n.textContent = text; svg.append(n); };
  add('circle', { cx: 32, cy: 32, r: 29 }); add('circle', { cx: 32, cy: 32, r: 24 });
  add('text', { x: 32, y: 30 }, 'VIA NYM'); add('text', { x: 32, y: 41 }, new Date().toISOString().slice(11, 16));
  for (const y of [18, 27, 36, 45]) add('path', { d: `M64 ${y}q10-6 20 0t20 0 20 0 20 0` });
  svg.dataset.operator = operator.id;
  return svg;
}

function row(address, operator) {
  const status = el('p', { className: 'status', textContent: 'Waiting' });
  const money = el('dl', { className: 'money' });
  const hash = el('input', { type: 'text', placeholder: '0x… transaction hash', spellcheck: false, autocomplete: 'off', ariaLabel: `Transaction hash of a payment to ${short(address)}` });
  const check = el('button', { type: 'submit', className: 'quiet', textContent: 'Look up' });
  const answer = el('p', { className: 'note', role: 'status' });
  const form = el('form', {}, hash, check);
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); check.disabled = true; answer.textContent = `Asking ${operator.name}`;
    try {
      // Same operator as the balance, so the hash does not introduce this wallet to anyone new.
      const r = await payment(await openTunnel(), operator.url, hash.value.trim());
      answer.textContent = { paid: `Confirmed in block ${r.block?.toLocaleString('en-US')}.`, failed: `Reverted in block ${r.block?.toLocaleString('en-US')}. No money moved.`, unknown: 'Not in a block yet, or the hash is wrong.' }[r.state];
    } catch (err) { answer.textContent = `Could not look it up: ${err.message}`; }
    check.disabled = false;
  });
  const item = el('li', {}, el('div', { className: 'who' }, el('p', { className: 'mono address', textContent: address }), status), money,
    el('details', {}, el('summary', { textContent: 'Did a payment arrive?' }), form, answer));
  return { item, status, money };
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

$('ask').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('error').hidden = true; $('go').disabled = true;
  try {
    const addresses = parseAddresses($('addresses').value);
    const plan = assign(addresses, known);
    const views = new Map(plan.map(({ address, operator }) => [address, row(address, operator)]));
    $('rows').replaceChildren(...addresses.map((a) => views.get(a).item)); $('results').hidden = false;
    const mixFetch = await openTunnel().catch((err) => { $('results').hidden = true; throw err; });
    // Overlapping reads with a random gap: the order and spacing should not draw a line between them.
    await Promise.all(plan.map(async ({ address, operator }, i) => {
      const v = views.get(address);
      await pause(i * 600 + Math.random() * 1200);
      v.status.textContent = `Asking ${operator.name}`;
      const t = performance.now();
      seen.set(operator.id, address); drawSaw();
      try {
        const list = await balances(mixFetch, operator.url, address);
        v.money.replaceChildren(...list.map((b) => el('div', {}, el('dt', { textContent: b.symbol }), el('dd', { textContent: format(b.value) }))));
        v.status.textContent = `${operator.name} answered in ${((performance.now() - t) / 1000).toFixed(1)} s`;
        v.item.append(postmark(operator)); v.item.classList.add('done');
      } catch (err) {
        v.status.textContent = `${operator.name} did not answer (${err.message}). Press Check balances to ask it again. No other operator was told.`;
        v.item.classList.add('failed');
      }
    }));
  } catch (err) { $('error').textContent = err.message; $('error').hidden = false; }
  $('go').disabled = false;
});

$('sample').addEventListener('click', () => {
  $('addresses').value = '0x8894E0a0c962CB723c1976a4421c95949bE2D4E3\n0xF977814e90dA44bFA03b6295A0616a897441aceC';
  $('ask').requestSubmit();
});

$('prove').addEventListener('click', async () => {
  const out = $('proof'); out.hidden = false; out.replaceChildren(); $('prove').disabled = true;
  const line = (k, v, ok) => out.append(el('div', { className: ok ? 'ok' : 'bad' }, el('dt', { textContent: k }), el('dd', { textContent: v })));
  try {
    const mixFetch = await openTunnel();
    const ip = async (f) => (await (await f('https://api.ipify.org', { signal: AbortSignal.timeout(30_000) })).text()).trim();
    const [direct, mixed] = await Promise.all([ip(fetch), ip(mixFetch)]);
    line('Your own address', direct, true);
    line('Address over the mixnet', mixed, direct !== mixed);
    const violations = new Set();
    const note = (ev) => violations.add(ev.blockedURI.replace(/\/$/, ''));
    document.addEventListener('securitypolicyviolation', note);
    for (const o of OPERATORS) {
      let got = false;
      try { await fetch(o.url, { method: 'POST', body: '{}' }); got = true; } catch { /* refused: expected */ }
      await pause(50);
      const blocked = !got && [...violations].some((u) => u.startsWith(new URL(o.url).origin));
      line(`Direct request to ${o.name}`, blocked ? 'Blocked by the page policy' : 'It got out. This is a bug, please report it.', blocked);
    }
    document.removeEventListener('securitypolicyviolation', note);
  } catch (err) { line('Test stopped', err.message, false); }
  $('prove').disabled = false;
});

const s = (ms) => (ms === null ? 'failed' : `${(ms / 1000).toFixed(1)} s`);
$('latency').replaceChildren(...report.latency.map((f) => el('tr', {}, el('th', { scope: 'row', textContent: f.flow }), el('td', { textContent: s(f.direct) }), el('td', { textContent: s(f.mixnet) }), el('td', { textContent: s(f.mixnetFirst) }))));
$('report-note').textContent = `Medians of ${report.runs} calls per path on ${report.date}. The first call to an operator also opens the connection through the mixnet.`;
drawSaw();
