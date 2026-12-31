import { listBots } from './bot.js';
import { resolveSettings } from './settings.js';
import { readStatus } from './setup.js';

export function listPairedBots({ env, dataDir, sessionId }) {
  return listBots(dataDir)
    .filter((bot) => resolveSettings(env, dataDir, bot).ownerOpenId)
    .map((bot) => ({ bot, listener: readStatus({ dataDir, bot, sessionId }).listener }));
}
