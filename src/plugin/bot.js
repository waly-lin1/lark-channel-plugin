import { readdirSync } from 'node:fs';
import { join } from 'node:path';

export const DEFAULT_BOT = '';
const BOTS_DIRECTORY = 'bots';
const BOT_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const WINDOWS_DEVICE_NAMES = /^(con|prn|aux|nul|com\d|lpt\d)$/;

export const isBotName = (name) => BOT_NAME_PATTERN.test(name) && !WINDOWS_DEVICE_NAMES.test(name);

export function parseBotName(value) {
  const name = String(value ?? '').trim();
  if (name === DEFAULT_BOT || isBotName(name)) return name;
  throw new Error('机器人名只能用小写字母、数字、下划线和连字符，以字母或数字开头，最长 32 个字符，且不能是 Windows 设备名');
}

export function botDir(dataDir, bot) {
  return bot ? join(dataDir, BOTS_DIRECTORY, parseBotName(bot)) : dataDir;
}

export function listBots(dataDir) {
  let entries;
  try {
    entries = readdirSync(join(dataDir, BOTS_DIRECTORY), { withFileTypes: true });
  } catch {
    return [DEFAULT_BOT];
  }
  return [DEFAULT_BOT, ...entries.filter((entry) => entry.isDirectory() && isBotName(entry.name)).map((entry) => entry.name)];
}

export const commandSuffix = (bot) => (bot ? ` ${bot}` : '');
