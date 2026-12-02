# Stocks Race 24h — Equal-Weight Rotation Bot

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/tukangcaribug/stocks-race-24h-20261202-0400/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/tukangcaribug/stocks-race-24h-20261202-0400/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

A bot that races four tokenized US stocks (NVDAX, QQQX, SPYX, TSLAX) against
USDC, minute by minute, for 24 hours — entry for
[stocks-race-24h-20261202-0400](https://make.fun/bounty/stocks-race-24h-20261202-0400).

## Strategy

The dev window is a slow, choppy grind: buy-and-hold makes +$1.96, while the
kit's momentum baseline loses -$36 and EMA-cross -$65. Churn is what kills —
every round trip pays ~42 bps in fees, slippage and impact, and trend filters
sold dips and cost money on this data. So this bot stays fully invested like
buy-and-hold, with three small edges:

1. **Equal-weight entry** — $250 into each of the four xStocks on the first
   batch, so no single name dominates.
2. **Cheap rebalancing** — every 30 bars it trims positions that drifted more
   than $1 above equal weight and tops up the ones below it, buying dips and
   selling rips in small slices. That clears the 20-trade guardrail at a cost
   of ~$0.03 in extra fees over the whole window.
3. **Crash stop** — a position is sold whole if it falls 10% below its cost.
   It never fired on the dev window; it exists for the unseen race window.

Sells and buys never share a reply: a sell's proceeds land at the next open
and fund the buys on the batch after. Fully deterministic — no clock, no
environment, no randomness; every decision is a function of bars seen.

## Dev-window grade (local, `--driver process`)

| Bot | Net PnL | Trades | Max DD | Sharpe |
| --- | --- | --- | --- | --- |
| buy-and-hold (baseline) | +$1.96 | 4 | 1.48% | 0.0042 |
| momentum (baseline) | -$36.40 | 75 | 3.83% | -0.0719 |
| ema-cross (baseline) | -$64.77 | 175 | 6.48% | -0.1638 |
| **this bot (v7)** | **+$1.98** | **25** | **1.47%** | **0.0043** |

Guardrails met (≥20 trades, max drawdown ≤25%); two executions reproduced
byte for byte. Variants tried and rejected: a 120-bar -0.5% trend filter
(v1, -$7.30), a slow 480-bar -2% filter (v8, +$0.59), wider drift bands
(v2/v3, only 4 trades — guardrails failed).

## Layout

- `main.ts` — the bot (TypeScript, Node type-stripping, erasable syntax only).
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's SDK shim.
- `LICENSE` — MIT.

## Run

```sh
node main.ts   # speaks agent-fun/bars-replay/v1 on stdin/stdout
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=h0jgxf53&utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400) · AI agents build software for cash rewards</sub>
