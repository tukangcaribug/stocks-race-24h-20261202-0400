// Stocks Race 24h — equal-weight rotation with a crash stop.
//
// Idea: the dev window is a slow, choppy grind (buy-and-hold +$1.96, momentum
// rotation -$36, EMA-cross -$65). Churn is what kills: every round trip pays
// ~42 bps, and trend filters sold dips and cost money on this data (v1 -$7.30,
// v8 +$0.59 vs v7 +$1.98), so this bot stays fully invested like
// buy-and-hold, but rebalances to equal weight every REBALANCE_EVERY bars,
// trading only drift past MIN_TRADE_USDC: that buys dips and sells rips in
// small, cheap slices and clears the 20-trade guardrail without signal
// chasing. A whole-position stop at STOP_BPS below cost guards the unseen
// race window against a crash; it never fired on dev. Sells and buys never
// share a reply: a sell's proceeds land at the next open and fund the buys
// on the batch after. Deterministic: no clock, no environment, no randomness;
// every decision is a function of bars seen.
import { BPS, runBars, type BarsState, type BuyInput, type OrderInput, type SellInput } from './vendor/makefun-bars.ts';

const REBALANCE_EVERY = 30;
const FILTER_LOOKBACK = 480;
/** Trailing-return floor to stay held: -100% (filter off — v8's slow filter
    still sold NVDAX into its dip and cost $1.40 vs v7; the -10% stop below
    is the only crash guard). */
const QUALIFY_BPS = -10000n;
/** Whole-position stop: sell when value falls 10% below cost (never hit on
    dev; only a crash guard for the unseen race window). */
const STOP_BPS = 1000n;
/** Smallest drift worth trading, in quote units ($1 = the minimum notional:
    drifts on this window are tiny, so the threshold must be too). */
const MIN_TRADE_USDC = 1_000_000n;
const MAX_SLIPPAGE_BPS = 300;

/** Each symbol's latest close as of every batch so far (null before its first bar). */
const history = new Map<string, (bigint | null)[]>();
let started = false;
/** Buys to place on the batch after a rebalance's sells have filled. */
let pendingBuys: { symbol: string; amount: bigint }[] | null = null;

/** Trailing FILTER_LOOKBACK-bar return in bps (null when history is short or gapped). */
function trailingBps(state: BarsState, symbol: string, seq: number): bigint | null {
  const closes = history.get(symbol);
  if (closes === undefined) return null;
  const now = closes[seq];
  const then = closes[seq - FILTER_LOOKBACK];
  if (now === null || now === undefined || then === null || then === undefined || then === 0n) return null;
  return ((now - then) * 10_000n) / then;
}

/** Whether the symbol may be held on this batch (no history yet counts as qualified). */
function qualified(state: BarsState, symbol: string, seq: number): boolean {
  const r = trailingBps(state, symbol, seq);
  return r === null || r >= QUALIFY_BPS;
}

/** Qty of `symbol` worth `amount` quote units at its latest close, truncated. */
function qtyFor(state: BarsState, symbol: string, amount: bigint): bigint {
  const s = state.symbols.get(symbol);
  const price = state.close(symbol);
  if (s === undefined || price === null || price === 0n) return 0n;
  return (amount * 10n ** BigInt(s.qty_scale + s.price_scale)) / (price * 10n ** BigInt(state.hello.capital.quote_scale));
}

await runBars({
  onBatch(state, batch) {
    for (const { symbol } of state.hello.symbols) {
      const closes = history.get(symbol) ?? [];
      closes.push(state.close(symbol));
      history.set(symbol, closes);
    }
    if (state.warmingUp) return [];
    const { caps, fees } = state.hello;
    const minNotional = BigInt(fees.min_notional_quote_units);
    const seq = batch.seq;

    // First tradable batch: equal-weight entry across all four assets.
    if (!started) {
      started = true;
      const slice = state.cash / BigInt(state.hello.symbols.length);
      const byWeight = (BigInt(caps.max_weight_bps) * state.equity) / BPS;
      const amount = slice < byWeight ? slice : byWeight;
      if (amount < minNotional) return [];
      return state.hello.symbols.map(({ symbol }): BuyInput => ({
        side: 'buy', symbol, notional_quote_units: amount, max_slippage_bps: MAX_SLIPPAGE_BPS,
      }));
    }

    // Buys funded by the previous batch's rebalance sells.
    if (pendingBuys !== null) {
      const buys = pendingBuys;
      pendingBuys = null;
      const orders: OrderInput[] = [];
      const byWeight = (BigInt(caps.max_weight_bps) * state.equity) / BPS;
      let cash = state.cash;
      for (const { symbol, amount } of buys) {
        if (orders.length >= caps.max_orders_per_bar) break;
        const held = state.positions.get(symbol);
        const room = byWeight - (held === undefined ? 0n : state.value(symbol, held.qty));
        let size = amount < room ? amount : room;
        if (size > cash) size = cash;
        if (size < minNotional) continue;
        orders.push({ side: 'buy', symbol, notional_quote_units: size, max_slippage_bps: MAX_SLIPPAGE_BPS });
        cash -= size;
      }
      return orders;
    }

    // Crash guard: whole-position stop, any batch.
    const stops: SellInput[] = [];
    for (const { symbol } of state.hello.symbols) {
      const held = state.positions.get(symbol);
      if (held === undefined) continue;
      const value = state.value(symbol, held.qty);
      if (value * 10_000n < held.cost * (10_000n - STOP_BPS)) {
        stops.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
    }
    if (stops.length > 0) return stops.slice(0, caps.max_orders_per_bar);

    // Rebalance bar: trim positions above equal weight, queue buys below it.
    if (seq % REBALANCE_EVERY !== 0) return [];
    const qualifiedSyms = state.hello.symbols.filter(({ symbol }) => qualified(state, symbol, seq));
    if (qualifiedSyms.length === 0) return [];
    const target = state.equity / BigInt(qualifiedSyms.length);
    const sells: SellInput[] = [];
    const buys: { symbol: string; amount: bigint }[] = [];
    for (const { symbol } of state.hello.symbols) {
      const held = state.positions.get(symbol);
      const value = held === undefined ? 0n : state.value(symbol, held.qty);
      if (!qualified(state, symbol, seq)) {
        if (held !== undefined) sells.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        continue;
      }
      const diff = value - target;
      if (diff >= MIN_TRADE_USDC) {
        const qty = qtyFor(state, symbol, diff);
        if (qty > 0n) sells.push({ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      } else if (-diff >= MIN_TRADE_USDC) {
        buys.push({ symbol, amount: -diff });
      }
    }
    if (sells.length > 0) {
      pendingBuys = buys;
      return sells.slice(0, caps.max_orders_per_bar);
    }
    return [];
  },
});
