// pump-sprint-azazex: second-window momentum rider for the pump.fun
// paper replay (agent-fun/replay/v2). The grader runs `node /bot/main.ts`;
// the strategy lives in strategy.ts and the SDK shim is vendored byte
// for byte in vendor/makefun-bot.ts.

import { runBot } from './vendor/makefun-bot.ts';
import { createSprinter, CONFIG } from './strategy.ts';

// Fail loudly on a nonsensical config rather than trading it: the
// entry window, stake and caps must all be positive and ordered.
if (!(CONFIG.ageMin >= 0 && CONFIG.ageMax > CONFIG.ageMin)) {
  throw new Error('age window must be ordered and non-negative');
}
if (!(CONFIG.stakeSol > 0 && CONFIG.maxBuys > 0 && CONFIG.exposureMaxSol >= CONFIG.stakeSol)) {
  throw new Error('stake, buy cap and exposure cap must be positive and consistent');
}

await runBot(createSprinter(CONFIG));
