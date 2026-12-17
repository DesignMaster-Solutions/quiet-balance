# Quiet Balance

People who get paid in stablecoins check their wallets many times a day. Every check hands one server their home IP address and the full list of wallets they own. **Quiet Balance reads BNB Chain wallets through the Nym mixnet and sends each wallet to a different operator, so no operator gets your IP address and none sees two of your wallets.**

Live app: https://designmaster-solutions.github.io/quiet-balance/  
Video, 1 min 41 s: https://youtu.be/yeWKjvuDn3o  
Routing report with measured numbers: [REPORT.md](REPORT.md)

Built for the BNB Privacy Hackathon, Nym track (December 2026 to January 2027). All code in this repository was written during the hackathon. It is watch-only: it asks for public addresses and never for a key.

## What each side learns

| | Your IP address | Your wallets |
| --- | --- | --- |
| Ordinary wallet app, one RPC server | Yes | All of them, together |
| The same app behind a mixnet | No | All of them, together |
| Quiet Balance, each operator | No, it sees a Nym exit | One |

The second row is why the mixnet alone is not enough. It hides where a request came from. It cannot change what the request says, and a batched balance call lists all your wallets in one message.

## How it works

1. The page opens one mixnet tunnel with `@nymproject/mix-fetch`.
2. It pairs each address with one of five RPC operators at random. No operator gets two. The pairing lasts for the session, so refreshing does not show a wallet to someone new.
3. Each read is a single `eth_call` to Multicall3 on BNB Smart Chain: BNB, USDT, USDC and FDUSD in one round trip. Reads start in random order with random gaps.
4. "Did a payment arrive?" asks for the transaction receipt from the operator that already knows that wallet.

If an operator does not answer, the app says so and waits for you. It does not try the next one, because that would show the wallet to a second operator.

## How a leak is stopped

- The Content Security Policy in [`src/index.html`](src/index.html) names no RPC operator, so the browser refuses any direct request to one.
- There is no clearnet fallback. No tunnel, no request.
- The "Run the leak test" button attacks the page: it tries a direct request to each of the five operators and shows whether the browser refused it.
- `npm run report` runs the app's flows in Node and watches every TCP socket the process opens. It also makes one deliberate direct request, to show that the check can fail.

## BNB Chain parts

BNB Smart Chain mainnet, Multicall3, three BEP-20 stablecoins, the official `bsc-dataseed.bnbchain.org` endpoint and four other public RPC operators run by different companies.

## Run it

```
npm install
npm test          # pairing rules, error handling, page policy
npm run report    # real mixnet traffic, rewrites REPORT.md (a few minutes)
npm run build     # writes docs/, serve it with any static server
```

Node 22.17 or later. The public mixnet is not always quick: if no exit answers in 60 seconds, the report stops, changes nothing and asks you to run it again. We have seen four tries in a row fail, and the next one work.

## Limits

- Balances are public. Anyone who already knows an address can read it.
- Reads in one session leave through the same Nym exit. Operators who compare logs could match the exit address and the time.
- An operator can forward a read to another provider behind it. We can choose who we ask, not who they ask.
- The limit is five addresses per session, one per operator.
- The entry gateway sees your IP address and that you use Nym. It does not see the operators or the wallets.
- Some operators refuse some Nym exits. In one full run 1RPC answered 0 of 5 reads with HTTP 403, so bloXroute took its place. Some exits also accept a tunnel and then carry nothing: reloading the page picks another.
- Public RPC endpoints rate-limit. An operator can refuse a read, and the app then shows an error, never a zero.
- It reads. It does not sign or send.

MIT. Design Master Solutions.
