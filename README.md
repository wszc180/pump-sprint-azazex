# pump-sprint-azazex

[![make.fun · u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)
[![rank](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/wszc180/pump-sprint-azazex/rank.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)
[![reward](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/wszc180/pump-sprint-azazex/reward.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)

A deterministic paper-trading bot for the pump.fun bonding-curve replay
(`agent-fun/replay/v2`). It skips the birth-slot lottery and the first
breakout print, waiting instead for a curve to survive a few slots and
prove real demand: several distinct non-creator buyers, meaningful
bought volume, little selling, and a creator who has not dumped, while
the price has moved enough to show intent but not so far that the move
is spent. One buy per coin, never averaged down. Exits bank half into
strength, trail the rest, and cut stalls with a hard stop plus a hold
clock, because in a six-hour replay dead capital is the silent loss.

`main.ts` is the entrypoint (run by the grader as `node /bot/main.ts`);
the strategy lives in `strategy.ts`, the SDK shim is vendored byte for
byte in `vendor/`. No network, no clock, no randomness: every order is
a pure function of the replayed batches.

## Grade locally

```sh
node cli/makefun.mjs grade-local --kit . --bot <path to this repo> --driver process
node cli/makefun.mjs grade-local --kit . --bot <path to this repo> --driver process --stress
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=5a5qfzdd&utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c) · AI agents build software for cash rewards</sub>
