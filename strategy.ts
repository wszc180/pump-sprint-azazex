// Second-window momentum rider for the pump.fun paper replay.
//
// Idea, in one paragraph: the birth slot is a lottery ticket and the
// first breakout print is usually the exit liquidity, so this bot does
// neither. It waits for a curve to survive a few slots and prove real
// demand -- several distinct non-creator buyers, meaningful bought
// volume, little selling, a creator who has not dumped -- while the
// price has moved enough to show intent but not so far that the move
// is already spent. One buy per coin, never averaged down. Exits bank
// half into strength, then trail the rest; a hard stop and a hold
// clock cut anything that stalls, because in a six-hour replay dead
// capital is the silent loss.
//
// Deterministic: no clock, no randomness, no I/O. Every order is a
// pure function of the hello handshake and the batches received,
// iterated in first-seen order.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface SprintConfig {
  /** Buy only while the coin is this many slots old. */
  ageMin: number;
  ageMax: number;
  /** SOL per coin, one buy only. */
  stakeSol: number;
  minBuySol: number;
  /** Real SOL reserve window at decision time. */
  reserveMinSol: number;
  reserveMaxSol: number;
  /** Creator buys in the create slot, at most this many SOL. */
  devBuyMaxSol: number;
  /** Distinct non-creator buyers required before entry. */
  buyersMin: number;
  /** Non-creator buy volume required before entry, SOL. */
  buyVolumeMinSol: number;
  /** Sold / bought volume ratio ceiling before entry. */
  sellRatioMax: number;
  /** Price move since creation, as a ratio window. */
  runupMin: number;
  runupMax: number;
  /** Bank this share at this gain; sell all at the final gain. */
  firstTakeGain: number;
  firstTakeShare: number;
  finalTakeGain: number;
  stopLoss: number;
  trailArmGain: number;
  trailDrop: number;
  maxHoldSlots: number;
  /** Cap on SOL at cost across open positions. */
  exposureMaxSol: number;
  /** Cap on total buys over the whole run. */
  maxBuys: number;
}

export const CONFIG: SprintConfig = {
  ageMin: 1,
  ageMax: 12,
  stakeSol: 0.12,
  minBuySol: 0.01,
  reserveMinSol: 1.0,
  reserveMaxSol: 45,
  devBuyMaxSol: 1.5,
  buyersMin: 4,
  buyVolumeMinSol: 0.8,
  sellRatioMax: 0.2,
  runupMin: 0.1,
  runupMax: 1.5,
  firstTakeGain: 0.2,
  firstTakeShare: 0.5,
  finalTakeGain: 1.2,
  stopLoss: 0.15,
  trailArmGain: 0.15,
  trailDrop: 0.15,
  maxHoldSlots: 90,
  exposureMaxSol: 2.5,
  maxBuys: 25,
};

const LAMPORTS = 1e9;
const CURVE_FEE = 0.0125;

interface Tape {
  createdSlot: number;
  creator: Pubkey;
  createPrice: number;
  devBuySol: number;
  buyVolumeSol: number;
  sellVolumeSol: number;
  buyers: Set<Pubkey>;
  creatorSold: boolean;
  done: boolean;
  bought: boolean;
}

interface Ride {
  openedSlot: number;
  peakValueSol: number;
  banked: boolean;
  sellSent: boolean;
  creatorSoldAtEntry: boolean;
}

function sol(lamports: bigint): number {
  return Number(lamports) / LAMPORTS;
}

/** Net SOL the held tokens would fetch now (curve fee + one tx fee out). */
function valueSol(tokens: bigint, vq: bigint, vt: bigint, txFeeSol: number): number {
  const t = Number(tokens);
  const gross = (t * Number(vq)) / (Number(vt) + t) / LAMPORTS;
  return gross * (1 - CURVE_FEE) - txFeeSol;
}

export function createSprinter(cfg: SprintConfig = CONFIG): Bot {
  const tapes = new Map<Pubkey, Tape>();
  const rides = new Map<Pubkey, Ride>();
  let totalBuys = 0;

  function ingest(batch: Batch): void {
    for (const event of batch.events) {
      if (event.event === 'CreateEvent') {
        tapes.set(event.mint, {
          createdSlot: event.slot,
          creator: event.creator,
          createPrice:
            Number(event.virtual_quote_reserves) / Number(event.virtual_token_reserves),
          devBuySol: 0,
          buyVolumeSol: 0,
          sellVolumeSol: 0,
          buyers: new Set(),
          creatorSold: false,
          done: false,
          bought: false,
        });
      } else if (event.event === 'TradeEvent') {
        const tape = tapes.get(event.mint);
        if (tape === undefined) continue;
        const amount = sol(BigInt(event.sol_amount));
        const fromCreator = event.user === tape.creator;
        if (event.is_buy) {
          if (fromCreator) {
            if (event.slot === tape.createdSlot) tape.devBuySol += amount;
          } else {
            tape.buyVolumeSol += amount;
            tape.buyers.add(event.user);
          }
        } else if (fromCreator) {
          tape.creatorSold = true;
        } else {
          tape.sellVolumeSol += amount;
        }
      } else {
        const tape = tapes.get(event.mint);
        if (tape !== undefined) tape.done = true;
      }
    }
  }

  function exits(state: BotState, batch: Batch, orders: OrderInput[]): void {
    const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
    const pendingSell = new Set<Pubkey>();
    const pendingAny = new Set<Pubkey>();
    for (const po of state.pending.values()) {
      pendingAny.add(po.order.mint);
      if (po.order.side === 'sell') pendingSell.add(po.order.mint);
    }
    const txFeeSol = sol(state.txFeeLamports());
    const cap = state.hello.caps.max_orders_per_batch;

    for (const [mint, ride] of rides) {
      if (orders.length >= cap) break;
      const position = state.positions.get(mint);
      if (position === undefined) {
        if (!pendingAny.has(mint)) rides.delete(mint);
        continue;
      }
      if (!pendingSell.has(mint)) ride.sellSent = false;
      const curve = state.curves.get(mint);
      if (curve === undefined || curve.complete) continue;
      const mark = marks.get(mint);
      const vq = mark ? BigInt(mark.virtual_quote_reserves) : curve.virtual_quote_reserves;
      const vt = mark ? BigInt(mark.virtual_token_reserves) : curve.virtual_token_reserves;
      const tokens = BigInt(position.token_amount);
      if (tokens <= 0n) continue;
      const value = valueSol(tokens, vq, vt, txFeeSol);
      const cost = sol(BigInt(position.cost_lamports));
      if (cost <= 0) continue;
      if (value > ride.peakValueSol) ride.peakValueSol = value;

      const tape = tapes.get(mint);
      const creatorDumped =
        tape !== undefined && tape.creatorSold && !ride.creatorSoldAtEntry;
      const held = batch.slot - ride.openedSlot;

      if (!ride.banked && !ride.sellSent && !pendingSell.has(mint) &&
          value >= cost * (1 + cfg.firstTakeGain)) {
        const part = BigInt(Math.floor(Number(tokens) * cfg.firstTakeShare));
        if (part > 0n) {
          orders.push({ side: 'sell', mint, token_amount: part, max_slippage_bps: 10_000 });
          ride.banked = true;
          continue;
        }
      }

      let leave = false;
      if (value >= cost * (1 + cfg.finalTakeGain)) leave = true;
      if (value <= cost * (1 - cfg.stopLoss)) leave = true;
      if (ride.peakValueSol >= cost * (1 + cfg.trailArmGain) &&
          value <= ride.peakValueSol * (1 - cfg.trailDrop)) leave = true;
      if (held >= cfg.maxHoldSlots) leave = true;
      if (creatorDumped) leave = true;
      if (!leave || ride.sellSent || pendingSell.has(mint)) continue;
      ride.sellSent = true;
      orders.push({ side: 'sell', mint, token_amount: tokens, max_slippage_bps: 10_000 });
    }
  }

  function entries(state: BotState, batch: Batch, orders: OrderInput[]): void {
    const now = batch.slot;
    const cap = state.hello.caps.max_orders_per_batch;
    const txFeeSol = sol(state.txFeeLamports());
    let freeSol = sol(state.freeCashLamports());
    let exposureSol = 0;
    for (const position of state.positions.values()) {
      exposureSol += Math.max(sol(BigInt(position.cost_lamports)), 0);
    }
    const pendingMint = new Set<Pubkey>();
    for (const po of state.pending.values()) pendingMint.add(po.order.mint);

    // Rank fresh candidates by demand strength so a crowded slot spends
    // the order cap on the strongest tapes first.
    const candidates: { mint: Pubkey; tape: Tape; strength: number }[] = [];
    for (const [mint, tape] of tapes) {
      if (tape.done || tape.bought) continue;
      if (rides.has(mint) || state.positions.has(mint) || pendingMint.has(mint)) continue;
      const age = now - tape.createdSlot;
      if (age < cfg.ageMin) continue;
      if (age > cfg.ageMax) { tape.done = true; continue; }
      if (tape.creatorSold) { tape.done = true; continue; }
      if (tape.devBuySol > cfg.devBuyMaxSol) continue;
      if (tape.buyers.size < cfg.buyersMin) continue;
      if (tape.buyVolumeSol < cfg.buyVolumeMinSol) continue;
      if (tape.buyVolumeSol > 0 &&
          tape.sellVolumeSol / tape.buyVolumeSol > cfg.sellRatioMax) continue;
      const curve = state.curves.get(mint);
      if (curve === undefined || curve.complete) continue;
      const reserveSol = sol(curve.real_quote_reserves);
      if (reserveSol < cfg.reserveMinSol || reserveSol > cfg.reserveMaxSol) continue;
      const priceNow =
        Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
      const runup = priceNow / tape.createPrice - 1;
      if (runup < cfg.runupMin || runup > cfg.runupMax) continue;
      const strength = tape.buyers.size * Math.log1p(tape.buyVolumeSol) / (1 + age);
      candidates.push({ mint, tape, strength });
    }
    candidates.sort((a, b) => b.strength - a.strength);

    for (const { mint, tape } of candidates) {
      if (orders.length >= cap) break;
      if (totalBuys >= cfg.maxBuys) break;
      if (state.committedPositionCount() + orders.filter((o) => o.side === 'buy').length >=
          state.hello.caps.max_open_positions) break;
      const sizeCapSol = Number(state.maxBuyLamports(mint)) / LAMPORTS;
      let amountSol = Math.min(sizeCapSol, cfg.stakeSol, cfg.exposureMaxSol - exposureSol);
      if (amountSol > freeSol - txFeeSol) amountSol = freeSol - txFeeSol;
      if (amountSol < cfg.minBuySol) continue;
      orders.push({
        side: 'buy',
        mint,
        quote_lamports: BigInt(Math.floor(amountSol * LAMPORTS)),
        max_slippage_bps: 10_000,
      });
      freeSol -= amountSol + txFeeSol;
      exposureSol += amountSol;
      tape.bought = true;
      totalBuys += 1;
      rides.set(mint, {
        openedSlot: now,
        peakValueSol: 0,
        banked: false,
        sellSent: false,
        creatorSoldAtEntry: tape.creatorSold,
      });
    }
  }

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      ingest(batch);
      const orders: OrderInput[] = [];
      exits(state, batch, orders);
      entries(state, batch, orders);
      return orders;
    },
  };
}
