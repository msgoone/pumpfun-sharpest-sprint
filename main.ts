// Sharpest Pump.fun 6h paper bot: paced proof pyramid, bank-60, sybil shield.
// Parameters chosen from a 320-variant sweep (240 coarse + 80 refine) scored on the
// dev window plus four 6-hour quarter folds; the dip-proof lane was swept and
// disabled (it stole the 25-mint budget from stronger momentum entries).
import { runBot, type BotState, type Batch, type OrderInput } from './vendor/makefun-bot.ts';

const P = {
  shock: 16,          // % reserve drop from held peak -> exit
  growthCap: 80,      // max % reserve growth over 160 slots to enter
  growthMin: 10,
  pacing: 500,        // slots between fresh probes
  coinCap: 1.5,       // SOL max cost per coin
  bankPct: 60,        // % sold at +50%
  dip: 90,            // dip-proof lane effectively off (swept, hurt)
  trail: 20,
  hard: 8,
  probePct: 0.95,     // % of reserve per probe
  probeMax: 0.3,
  reserveMin: 5,
  reserveMax: 30,
  buyShare: 55,
  buyers: 4,
};
const SOL = 1e9;
interface MintInfo {
  creator: string;
  hist: { slot: number; reserve: number }[];
  trades: { slot: number; buy: boolean; sol: number; user: string }[];
  peakReserve: number;
  maxHolderBps: number;
  lastReserve: number;
  complete: boolean;
}
interface Held {
  entrySlot: number;
  adds: number;
  banked: boolean;
  peakRatio: number;
  peakReserve: number;
  lastAddReserve: number;
  filler: boolean;
}
const mints = new Map<string, MintInfo>();
const held = new Map<string, Held>();
const traded = new Set<string>();
const harvested = new Set<string>();
const creatorShocks = new Map<string, number>();
const bannedCreators = new Set<string>();
let lastProbeSlot = -1e9;
let firstSlot = -1;
let equityPeak = 10;

function info(mint: string): MintInfo {
  let m = mints.get(mint);
  if (!m) {
    m = { creator: '', hist: [], trades: [], peakReserve: 0, maxHolderBps: 0, lastReserve: 0, complete: false };
    mints.set(mint, m);
  }
  return m;
}
function windowStats(m: MintInfo, slot: number) {
  const from = slot - 160;
  let buyVol = 0, sellVol = 0;
  const buyers = new Set<string>();
  let sellerMax = 0;
  const sellBy = new Map<string, number>();
  for (const t of m.trades) {
    if (t.slot < from) continue;
    if (t.buy) { buyVol += t.sol; buyers.add(t.user); }
    else { sellVol += t.sol; sellBy.set(t.user, (sellBy.get(t.user) ?? 0) + t.sol); }
  }
  for (const v of sellBy.values()) sellerMax = Math.max(sellerMax, v);
  const total = buyVol + sellVol;
  let oldReserve = m.hist.length ? m.hist[0].reserve : m.lastReserve;
  for (const h of m.hist) { if (h.slot <= from) oldReserve = h.reserve; else break; }
  const growth = oldReserve > 0 ? ((m.lastReserve - oldReserve) / oldReserve) * 100 : 0;
  return {
    buyers: buyers.size,
    buyShare: total > 0 ? (buyVol / total) * 100 : 0,
    sellerShare: total > 0 ? (sellerMax / total) * 100 : 0,
    growth,
  };
}
function markValue(state: BotState, mint: string): number {
  const pos = state.positions.get(mint);
  const curve = state.curves.get(mint);
  if (!pos || !curve || curve.virtual_token_reserves === 0n) return 0;
  return Number((pos.token_amount * curve.virtual_quote_reserves) / curve.virtual_token_reserves) / SOL;
}

await runBot({
  onBatch(state: BotState, batch: Batch): OrderInput[] {
    const slot = batch.slot;
    if (firstSlot < 0) firstSlot = slot;
    const orders: OrderInput[] = [];
    const touched = new Set<string>();
    for (const ev of batch.events) {
      const m = info(ev.mint);
      touched.add(ev.mint);
      if (ev.event === 'CreateEvent') { m.creator = ev.creator; }
      if (ev.event === 'CompleteEvent') { m.complete = true; }
      if (ev.event === 'TradeEvent') {
        m.creator = ev.creator || m.creator;
        const reserve = Number(BigInt(ev.real_quote_reserves)) / SOL;
        m.lastReserve = reserve;
        m.peakReserve = Math.max(m.peakReserve, reserve);
        m.hist.push({ slot, reserve });
        if (m.hist.length > 400) m.hist.splice(0, m.hist.length - 400);
        m.trades.push({ slot, buy: ev.is_buy, sol: Number(BigInt(ev.quote_amount)) / SOL, user: ev.user });
        if (m.trades.length > 600) m.trades.splice(0, m.trades.length - 600);
        m.maxHolderBps = 0;
        for (const s of ev.shareholders ?? []) m.maxHolderBps = Math.max(m.maxHolderBps, s.share_bps);
      }
    }
    // sync held map with actual positions
    for (const mint of [...held.keys()]) if (!state.positions.has(mint)) held.delete(mint);
    // equity / DD ladder
    let equity = Number(state.cash) / SOL;
    for (const mint of state.positions.keys()) equity += markValue(state, mint);
    equityPeak = Math.max(equityPeak, equity);
    const dd = equityPeak > 0 ? ((equityPeak - equity) / equityPeak) * 100 : 0;
    const ddScale = dd > 20 ? 0.25 : dd > 12 ? 0.45 : dd > 6 ? 0.7 : 1;

    const sellAll = (mint: string) => {
      const pos = state.positions.get(mint);
      if (!pos || pos.token_amount === 0n) return;
      orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 3000 });
      harvested.add(mint);
    };

    // ---- exits + pyramid adds on held coins
    for (const [mint, pos] of state.positions) {
      const m = info(mint);
      const h = held.get(mint) ?? { entrySlot: slot, adds: 0, banked: false, peakRatio: 1, peakReserve: m.lastReserve, lastAddReserve: m.lastReserve, filler: false };
      held.set(mint, h);
      const cost = Number(pos.cost_lamports) / SOL;
      const value = markValue(state, mint);
      const ratio = cost > 0 ? value / cost : 1;
      h.peakRatio = Math.max(h.peakRatio, ratio);
      h.peakReserve = Math.max(h.peakReserve, m.lastReserve);
      const reserveDrop = h.peakReserve > 0 ? ((h.peakReserve - m.lastReserve) / h.peakReserve) * 100 : 0;
      const age = slot - h.entrySlot;
      if (m.complete) continue;
      if (m.lastReserve >= 83.5) { sellAll(mint); continue; }                       // completer door
      if (reserveDrop >= P.shock && age > 20) {                                     // shock exit
        if (m.creator) {
          const n = (creatorShocks.get(m.creator) ?? 0) + 1;
          creatorShocks.set(m.creator, n);
          if (n >= 3) bannedCreators.add(m.creator);                                // sybil shield
        }
        sellAll(mint); continue;
      }
      if (ratio <= 1 - P.hard / 100) { sellAll(mint); continue; }                   // hard stop
      if (h.peakRatio >= 1.3 && ratio <= h.peakRatio * (1 - P.trail / 100)) { sellAll(mint); continue; }
      if (ratio >= 3) { sellAll(mint); continue; }                                  // TP +200%
      if (age > 600) { sellAll(mint); continue; }                                   // time exit
      if (age > 300 && ratio < 1.05) { sellAll(mint); continue; }                   // stale recycle
      if (h.filler && age > 200) { sellAll(mint); continue; }
      if (P.bankPct > 0 && !h.banked && ratio >= 1.5) {                             // bank half
        const amt = (pos.token_amount * BigInt(P.bankPct)) / 100n;
        if (amt > 0n) orders.push({ side: 'sell', mint, token_amount: amt, max_slippage_bps: 3000 });
        h.banked = true;
        continue;
      }
      // earned pyramid add: reserve climbed +4% since last add, proof still holds
      if (!h.banked && h.adds < 5 && cost < P.coinCap && m.lastReserve >= h.lastAddReserve * 1.04
          && m.lastReserve <= 60 && orders.length < 14) {
        const st = windowStats(m, slot);
        if (st.buyShare >= 55 && st.buyers >= 4) {
          const want = Math.min((m.lastReserve * P.probePct) / 100, P.probeMax, P.coinCap - cost) * ddScale;
          const cap = Number(state.maxBuyLamports(mint)) / SOL;
          const size = Math.min(want, cap * 0.99);
          if (size >= 0.02 && Number(state.freeCashLamports()) / SOL > size + 0.01) {
            orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(size * SOL)), max_slippage_bps: 3000 });
            h.adds++; h.lastAddReserve = m.lastReserve;
          }
        }
      }
    }

    // ---- fresh probes
    const elapsed = slot - firstSlot;
    const needFiller = traded.size < 22 && elapsed > 25000;
    if (state.committedPositionCount() < 5 && traded.size < 25 && slot - lastProbeSlot >= (needFiller ? 200 : P.pacing)) {
      const creatorOpen = new Map<string, number>();
      for (const mint of state.positions.keys()) {
        const c = info(mint).creator;
        creatorOpen.set(c, (creatorOpen.get(c) ?? 0) + 1);
      }
      let best: { mint: string; score: number; filler: boolean } | null = null;
      for (const mint of touched) {
        if (state.positions.has(mint) || harvested.has(mint)) continue;
        const m = info(mint);
        if (m.complete || m.lastReserve < P.reserveMin || m.lastReserve > P.reserveMax) continue;
        if (m.creator && bannedCreators.has(m.creator)) continue;
        if ((creatorOpen.get(m.creator) ?? 0) >= 2) continue;
        if (m.maxHolderBps > 3000) continue;                                        // holder veto
        const st = windowStats(m, slot);
        const pullback = m.peakReserve > 0 ? ((m.peakReserve - m.lastReserve) / m.peakReserve) * 100 : 0;
        const dipProof = pullback >= P.dip && st.buyShare >= P.buyShare && st.buyers >= P.buyers;
        const momentum = st.growth >= P.growthMin && st.growth <= P.growthCap
          && st.buyShare >= P.buyShare && st.buyers >= P.buyers && st.sellerShare <= 35;
        if (momentum || dipProof) {
          const score = st.buyers + st.buyShare / 10 + (dipProof ? 25 : 0) - Math.abs(st.growth - 40) / 10;
          if (!best || score > best.score) best = { mint, score, filler: false };
        } else if (needFiller && st.buyShare >= 50 && st.buyers >= 3 && m.lastReserve >= 2) {
          const score = st.buyers;
          if (!best || score > best.score) best = { mint, score, filler: true };
        }
      }
      if (best) {
        const m = info(best.mint);
        const want = best.filler ? 0.03
          : Math.min((m.lastReserve * P.probePct) / 100, P.probeMax) * ddScale;
        const cap = Number(state.maxBuyLamports(best.mint)) / SOL;
        const size = Math.min(want, cap * 0.99);
        if (size >= 0.015 && Number(state.freeCashLamports()) / SOL > size + 0.01) {
          orders.push({ side: 'buy', mint: best.mint, quote_lamports: BigInt(Math.floor(size * SOL)), max_slippage_bps: 3000 });
          traded.add(best.mint);
          held.set(best.mint, { entrySlot: slot, adds: 0, banked: false, peakRatio: 1, peakReserve: m.lastReserve, lastAddReserve: m.lastReserve, filler: best.filler });
          lastProbeSlot = slot;
        }
      }
    }
    return orders.slice(0, 16);
  },
});
