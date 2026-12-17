// Everything the app asks BNB Chain, and who it asks. No network code here: callers pass a fetch.
import { encodeFunctionData, decodeFunctionResult, parseAbi, isAddress, getAddress } from 'viem';

const abi = parseAbi([
  'function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[])',
  'function getEthBalance(address) view returns (uint256)',
  'function balanceOf(address) view returns (uint256)',
]);
const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11';

// One entry per independent operator. Two hosts run by the same company would count as one observer.
export const OPERATORS = [
  { id: 'bnbchain', name: 'BNB Chain', url: 'https://bsc-dataseed.bnbchain.org' },
  { id: 'publicnode', name: 'PublicNode', url: 'https://bsc-rpc.publicnode.com' },
  { id: 'thirdweb', name: 'thirdweb', url: 'https://56.rpc.thirdweb.com' },
  { id: 'blast', name: 'Blast API', url: 'https://bsc-mainnet.public.blastapi.io' },
  { id: 'bloxroute', name: 'bloXroute', url: 'https://bsc.rpc.blxrbdn.com' },
];

// Symbols and the 18 decimals were read from the contracts.
export const TOKENS = [
  { symbol: 'USDT', address: '0x55d398326f99059fF775485246999027B3197955' },
  { symbol: 'USDC', address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d' },
  { symbol: 'FDUSD', address: '0xc5f0f7b66764F6ec8C8Dff7BA683102295E16409' },
];

export function parseAddresses(text) {
  const words = text.split(/[\s,;]+/).filter(Boolean);
  const bad = words.filter((w) => !isAddress(w));
  if (bad.length) {
    // 64 hex digits is the shape of a private key. Never echo it back.
    if (bad.some((w) => /^(0x)?[0-9a-f]{64}$/i.test(w))) throw new Error('That looks like a private key. This page only needs public addresses. Clear the box.');
    throw new Error(`Not a BNB Chain address: ${bad[0].slice(0, 12)}`);
  }
  const list = [...new Set(words.map((w) => getAddress(w)))];
  if (!list.length) throw new Error('Paste at least one address.');
  if (list.length > OPERATORS.length) throw new Error(`Up to ${OPERATORS.length} addresses at a time. Each one goes to a different operator, and there are ${OPERATORS.length}.`);
  return list;
}

export function shuffle(list, random = secureRandom) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
const secureRandom = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;

// Each address goes to exactly one operator, and no operator gets two.
// The pairing is kept for the session: asking again must not show the address to someone new.
export function assign(addresses, known = new Map(), random) {
  const taken = new Set([...known.values()].map((o) => o.id));
  const free = shuffle(OPERATORS.filter((o) => !taken.has(o.id)), random);
  const fresh = addresses.filter((a) => !known.has(a)).length;
  if (fresh > free.length) throw new Error(`Only ${free.length} of the ${OPERATORS.length} operators have not seen an address of yours in this session. Remove ${fresh - free.length} new address${fresh - free.length > 1 ? 'es' : ''}.`);
  for (const a of addresses) if (!known.has(a)) known.set(a, free.shift());
  return shuffle(addresses, random).map((address) => ({ address, operator: known.get(address) }));
}

export async function rpc(fetchFn, url, method, params, timeoutMs = 45_000) {
  const ask = () => fetchFn(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  // Pooled mixnet connections get dropped. These calls only read, so one repeat is safe,
  // and it goes to the same operator. A timeout is not repeated: the first request may still be running.
  const res = await ask().catch((e) => { if (e?.name === 'TimeoutError') throw e; return ask(); });
  if (!res.ok) throw new Error(`server answered HTTP ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(body.error.message ?? 'server returned an error');
  return body.result;
}

export async function balances(fetchFn, url, address) {
  const calls = [
    { target: MULTICALL3, fn: 'getEthBalance' },
    ...TOKENS.map((t) => ({ target: t.address, fn: 'balanceOf' })),
  ];
  const data = encodeFunctionData({
    abi,
    functionName: 'aggregate3',
    args: [calls.map((c) => ({ target: c.target, allowFailure: true, callData: encodeFunctionData({ abi, functionName: c.fn, args: [address] }) }))],
  });
  const raw = await rpc(fetchFn, url, 'eth_call', [{ to: MULTICALL3, data }, 'latest']);
  const out = decodeFunctionResult({ abi, functionName: 'aggregate3', data: raw });
  // A read that failed is null, never zero: "0 USDT" would be a lie about someone's money.
  return ['BNB', ...TOKENS.map((t) => t.symbol)].map((symbol, i) => ({
    symbol,
    value: out[i].success && out[i].returnData !== '0x' ? decodeFunctionResult({ abi, functionName: calls[i].fn, data: out[i].returnData }) : null,
  }));
}

export async function payment(fetchFn, url, hash) {
  if (!/^0x[0-9a-f]{64}$/i.test(hash)) throw new Error('A transaction hash is 0x followed by 64 characters.');
  const receipt = await rpc(fetchFn, url, 'eth_getTransactionReceipt', [hash]);
  if (!receipt) return { state: 'unknown' };
  return { state: receipt.status === '0x1' ? 'paid' : 'failed', block: Number(receipt.blockNumber) };
}

export function format(value) {
  if (value === null) return 'not read';
  const s = value.toString().padStart(19, '0');
  const whole = s.slice(0, -18).replace(/\B(?=(\d{3})+$)/g, ',');
  if (value > 0n && value < 10n ** 14n) return '<0.0001';
  return `${whole}.${s.slice(-18, -14)}`;
}

// The mixnet client can look for an exit forever. Waiting in silence would look like a broken page.
export function within(ms, work, message) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
