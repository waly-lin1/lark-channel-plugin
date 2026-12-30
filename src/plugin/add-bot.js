import { runLarkCli } from '../lark-cli-runner.js';
import { isNamableBot } from './bot-choices.js';
import { readProfiles } from './bot-profile.js';

const ADD_TIMEOUT_MS = 60000;
const APP_ID_PATTERN = /^cli_[A-Za-z0-9]+$/;
export const BRANDS = ['lark', 'feishu'];

export function assertBotName(name) {
  if (!isNamableBot(name)) {
    throw new Error('名字只能用小写字母、数字、下划线和连字符，以字母或数字开头，最长 32 个字符，且不能以 cli_ 开头');
  }
}

export function assertAppId(appId) {
  if (!APP_ID_PATTERN.test(appId)) throw new Error('App ID 应以 cli_ 开头，只含字母和数字');
}

const redact = (text, secret) => text.split(secret).join('***').replace(/(ou_|oc_|om_|cli_)[A-Za-z0-9]+/g, '$1***');

export async function addBot({ bin, name, brand, appId, secret, run = runLarkCli }) {
  assertBotName(name);
  assertAppId(appId);
  if (!BRANDS.includes(brand)) throw new Error(`版本只能是 ${BRANDS.join(' 或 ')}`);
  if (!secret) throw new Error('App Secret 不能为空');
  const profiles = await readProfiles(bin, run);
  if (profiles.some((profile) => profile.name === name)) throw new Error(`lark-cli 里已经有名为 ${name} 的 profile`);
  try {
    await run({
      bin,
      args: ['profile', 'add', '--name', name, '--app-id', appId, '--brand', brand, '--app-secret-stdin'],
      stdinText: secret,
      timeoutMs: ADD_TIMEOUT_MS,
    });
  } catch (error) {
    throw new Error(redact(error.message, secret));
  }
}
