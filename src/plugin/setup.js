import { randomInt } from 'node:crypto';
import { profileArgs, runLarkCli, spawnLarkCli } from '../lark-cli-runner.js';
import { parseConsumeLine } from '../lark-cli-gateway.js';
import { killProcessTree } from '../process-tree.js';
import { assertBotProfile } from './bot-profile.js';
import { botDir, commandSuffix, DEFAULT_BOT } from './bot.js';
import { dataFiles, readJson, writeJson } from './data-files.js';
import { idempotencyKey } from './lark-sender.js';
import { findSessionBot, processIsAlive, readBinding } from './session-binding.js';
import { RETURN_FULL } from './settings.js';

const MIN_NODE_MAJOR = 18;
const EVENT_KEY = 'im.message.receive_v1';
const PAIR_TIMEOUT_MS = 180000;
const COMMAND_TIMEOUT_MS = 30000;
const listenCommand = (bot) => `/lark-channel:listen${commandSuffix(bot)}`;
const botLabel = (bot) => (bot ? `机器人 ${bot}` : '默认机器人');

export const pairedMessage = (bot) =>
  `lark-channel 配对成功，还差一步：在要使用的 Claude Code 会话里运行 ${listenCommand(bot)}，之后才能收发消息。`
  + '默认只推送完成提醒，想收到完整回答，请在 /config 里把 Return content 设为 full。';

export function readStatus({ dataDir, bot = DEFAULT_BOT, sessionId }) {
  const directory = botDir(dataDir, bot);
  const binding = readBinding(directory);
  const sessionBot = findSessionBot(dataDir, sessionId);
  let listener = 'none';
  if (binding && processIsAlive(binding.serverPid)) listener = binding.sessionId === sessionId ? 'this' : 'other';
  return {
    paired: Boolean(readJson(dataFiles(directory).config)?.ownerOpenId),
    listener,
    otherBot: sessionBot === bot ? undefined : sessionBot,
  };
}

export function describeStatus({ paired, listener, otherBot }, { bot = DEFAULT_BOT, returnContent }) {
  const listening = {
    this: '本会话正在监听',
    other: `另一个会话正在监听，在本会话运行 ${listenCommand(bot)} 会接管`,
    none: `没有会话在监听，手机发的消息不会有回应。运行 ${listenCommand(bot)} 开始`,
  };
  const full = returnContent === RETURN_FULL;
  return [
    botLabel(bot),
    `配对：${paired ? '已配对' : '未配对'}`,
    `监听：${listening[listener]}`,
    ...(otherBot === undefined ? [] : [`注意：本会话现在监听的是${botLabel(otherBot)}`]),
    `返回内容：${full ? 'full（完整回答）' : 'notice（只发完成提醒，可在 /config 改为 full）'}`,
  ];
}

const CHECK_HINTS = {
  'lark-cli installed': '没有找到 lark-cli，运行 npm install -g @larksuite/cli',
  'lark-cli configured': 'lark-cli 还没有配置应用，运行 lark-cli config init --new',
  credentials_available: '凭证不可用，请检查 App ID 和 App Secret',
  console_event_published: '开发者后台没有发布 im.message.receive_v1 事件（订阅方式选长连接，改完要发布版本）',
  scopes_granted: '权限没开通：im:message.p2p_msg:readonly、im:message:send_as_bot（开通后要发布版本）',
};

export function formatCheck({ name, ok }) {
  if (ok) return `OK   ${name}`;
  return CHECK_HINTS[name] ? `FAIL ${name}：${CHECK_HINTS[name]}` : `FAIL ${name}`;
}

export function pairingCode() {
  return String(randomInt(0, 1000000)).padStart(6, '0');
}

export async function checkPrerequisites({ bin, bot = DEFAULT_BOT, run = runLarkCli, nodeVersion = process.versions.node }) {
  const call = (args) => run({ bin, args, timeoutMs: COMMAND_TIMEOUT_MS });
  const results = [{ name: `node ${nodeVersion}`, ok: Number(nodeVersion.split('.')[0]) >= MIN_NODE_MAJOR }];
  const attempt = async (name, args) => {
    try {
      const output = await call(args);
      results.push({ name, ok: true });
      return output;
    } catch {
      results.push({ name, ok: false });
      return undefined;
    }
  };
  if ((await attempt('lark-cli installed', ['--version'])) === undefined) return results;
  if (bot) {
    try {
      await assertBotProfile({ bin, bot, run });
      results.push({ name: `profile ${bot}`, ok: true });
    } catch (error) {
      results.push({ name: `profile ${bot}: ${error.message}`, ok: false });
      return results;
    }
  }
  if ((await attempt('lark-cli configured', ['config', 'show', ...profileArgs(bot)])) === undefined) return results;
  const preview = await attempt('event consume preview', ['event', 'consume', EVENT_KEY, '--as', 'bot', '--dry-run', ...profileArgs(bot)]);
  if (preview !== undefined) results.push(...parsePreconditions(preview));
  return results;
}

export function parsePreconditions(stdout) {
  try {
    const preconditions = JSON.parse(stdout).data.decision.preconditions;
    return preconditions.map(({ name, status }) => ({ name, ok: status === 'ok' }));
  } catch {
    return [{ name: 'preconditions unreadable', ok: false }];
  }
}

export function waitForCode({ bin, bot, code, spawn, timeoutMs = PAIR_TIMEOUT_MS, killTree = killProcessTree }) {
  return new Promise((resolve, reject) => {
    const child = spawnLarkCli(bin, ['event', 'consume', EVENT_KEY, '--as', 'bot', ...profileArgs(bot)], spawn);
    let pending = '';
    const finish = (settle, value) => {
      clearTimeout(timer);
      killTree(child.pid);
      settle(value);
    };
    const timer = setTimeout(() => finish(reject, new Error('没有在限定时间内收到配对码')), timeoutMs);
    child.stdout.on('data', (chunk) => {
      pending += chunk;
      const lines = pending.split('\n');
      pending = lines.pop();
      const match = lines.map(parseConsumeLine).find((event) =>
        event?.senderType === 'user' && event.chatType === 'p2p' && String(event.text).trim() === code);
      if (match) finish(resolve, match.senderOpenId);
    });
    child.stderr.on('data', () => {});
    child.on('error', (error) => finish(reject, error));
    child.on('close', () => finish(reject, new Error('lark-cli event consume 提前退出')));
  });
}

export async function pair({ dataDir, bot = DEFAULT_BOT, bin, savedBin, code, spawn, run = runLarkCli, killTree, timeoutMs }) {
  const directory = botDir(dataDir, bot);
  const binding = readBinding(directory);
  if (binding && processIsAlive(binding.serverPid)) {
    throw new Error('有会话正在监听这个机器人，先在那个会话里运行 /lark-channel:stop');
  }
  if (bot) await assertBotProfile({ bin, bot, run });
  const openId = await waitForCode({ bin, bot, code, spawn, killTree, timeoutMs });
  const file = dataFiles(directory).config;
  writeJson(file, { ...readJson(file), ownerOpenId: openId, ...(savedBin && { larkCliBin: savedBin }) });
  await run({
    bin,
    args: ['im', '+messages-send', '--as', 'bot', '--user-id', openId, '--idempotency-key', idempotencyKey(`pair|${openId}|${code}`, 0), '--text', '-', ...profileArgs(bot)],
    stdinText: pairedMessage(bot),
    timeoutMs: COMMAND_TIMEOUT_MS,
  });
}
