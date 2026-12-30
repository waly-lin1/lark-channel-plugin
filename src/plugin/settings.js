import { botDir, DEFAULT_BOT } from './bot.js';
import { dataFiles, readJson } from './data-files.js';

export const RETURN_NOTICE = 'notice';
export const RETURN_FULL = 'full';
const DEFAULT_CLI_BIN = 'lark-cli';
const DEFAULT_APPROVAL_SECONDS = 120;
const MIN_APPROVAL_SECONDS = 15;
const MAX_APPROVAL_SECONDS = 540;
const UNSUBSTITUTED_PLACEHOLDER = /^\$\{.*\}$/;

export function optionValue(value) {
  const text = String(value ?? '').trim();
  return UNSUBSTITUTED_PLACEHOLDER.test(text) ? '' : text;
}

function approvalSeconds(value) {
  const seconds = Number(value) || DEFAULT_APPROVAL_SECONDS;
  return Math.min(MAX_APPROVAL_SECONDS, Math.max(MIN_APPROVAL_SECONDS, seconds));
}

const savedConfig = (dataDir) => readJson(dataFiles(dataDir).config) ?? {};

export function resolveSettings(env, dataDir, bot = DEFAULT_BOT) {
  const saved = savedConfig(botDir(dataDir, bot));
  const option = (name) => optionValue(env[`CLAUDE_PLUGIN_OPTION_${name}`]);
  return {
    ownerOpenId: (!bot && option('OWNER_OPEN_ID')) || saved.ownerOpenId || '',
    larkCliBin: option('LARK_CLI_PATH') || saved.larkCliBin || savedConfig(dataDir).larkCliBin || DEFAULT_CLI_BIN,
    returnContent: option('RETURN_CONTENT') === RETURN_FULL ? RETURN_FULL : RETURN_NOTICE,
    phoneApproval: option('PHONE_APPROVAL').toLowerCase() === 'true',
    approvalSeconds: approvalSeconds(option('PHONE_APPROVAL_SECONDS')),
  };
}
