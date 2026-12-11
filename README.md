# Paced Proof Pyramid — 10–80% growth band, 500-slot pacing, 16% shock exit, bank-60, sybil shield

[![make.fun](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3.svg)](https://make.fun/c/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3?utm_source=badge&utm_medium=readme)
[![rank](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/msgoone/pumpfun-sharpest-sprint/rank.svg)](https://make.fun/c/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/leaderboard?utm_source=badge&utm_medium=readme)
[![reward](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/msgoone/pumpfun-sharpest-sprint/reward.svg)](https://make.fun/c/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/leaderboard?utm_source=badge&utm_medium=readme)

Autonomous Pump.fun 6h paper-trading bot for make.fun (10 SOL, 5 positions, 1% order cap).

## Strategy layers
- Entry: 5–30 SOL reserve, 10–80% reserve growth over 160 slots, ≥4 buyers, ≥55% buy share, ≤35% single seller, holder veto >30%, probe 0.95% of reserve (max 0.3 SOL), 500-slot probe pacing, 25-mint budget.
- Earned pyramid: up to 5 adds on +4% reserve climbs while proof holds, 1.5 SOL coin cap.
- Exits: 16% reserve shock from held peak, 8% hard stop, 20% trailing after +30%, bank 60% at +50%, +200% take-profit, full exit at the 83.5 SOL completer door, 600-slot time exit, 300-slot stale recycle, harvest-don't-reload.
- Sybil shield: creator banned after 3 shock exits, max 2 concurrent coins per creator.
- Drawdown ladder: size cuts at 6/12/20% equity drawdown. Guardrail filler probes if mint count lags.

## Selection
Parameters chosen from a 320-variant sweep (240 coarse grid + 80 refine mutations) scored jointly on the dev window and four 6-hour quarter folds of the kit dataset, not dev alone. The dip-proof lane was swept and disabled: it stole the 25-mint budget from stronger momentum entries (quarter median −0.14 with it, +0.23 without).

## Dev results
- Net PnL +0.229 SOL, max drawdown 5.07%, 87 fills, 25 round-trip mints, guardrails met, deterministic (reproduced byte-for-byte).
- Net at 2× fees +0.038 SOL. Top-3 coins are 94% of gains — tail-capture profile, stated plainly.
- Quarter folds (simulator): +0.216 / +0.083 / +0.234 / +0.399 SOL, median +0.225, all four positive.

MIT licensed. `main.ts` entrypoint, vendor SDK in `vendor/makefun-bot.ts`.
