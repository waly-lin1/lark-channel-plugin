import { runLarkCli } from '../lark-cli-runner.js';
import { readProfiles } from './bot-profile.js';
import { DEFAULT_BOT, isBotName } from './bot.js';
import { readStatus } from './setup.js';

const APP_ID_PREFIX = 'cli_';
const LISTENER_LABELS = { this: '本会话监听中', other: '其他会话监听中', none: '没有会话监听' };

export const isNamableBot = (name) => isBotName(name) && !name.startsWith(APP_ID_PREFIX);

export async function listBotChoices({ dataDir, sessionId, bin, run = runLarkCli }) {
  const profiles = await readProfiles(bin, run);
  const defaultProfile = profiles.find((profile) => profile.effective ?? profile.active);
  const named = profiles.filter((profile) =>
    profile !== defaultProfile && isNamableBot(profile.name)
    && !(profile.appId && profile.appId === defaultProfile?.appId));
  const bots = [...(defaultProfile ? [DEFAULT_BOT] : []), ...named.map((profile) => profile.name)];
  return bots.map((bot) => ({ bot, ...readStatus({ dataDir, bot, sessionId }) }));
}

export function describeChoices(choices) {
  const lines = choices.map(({ bot, paired, listener }) =>
    `${bot || '默认机器人'} · ${paired ? '已配对' : '未配对'} · ${LISTENER_LABELS[listener]}`);
  return [...lines, '添加机器人'].map((line, index) => `${index + 1}. ${line}`);
}
