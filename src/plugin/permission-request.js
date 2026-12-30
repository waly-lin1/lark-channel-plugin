import { splitText } from '../text-chunker.js';
import { botDir } from './bot.js';
import { closeRequest, openRequest, readVerdict } from './approvals.js';
import { createSender, idempotencyKey } from './lark-sender.js';
import { findSessionBot, isSessionListening } from './session-binding.js';
import { resolveSettings } from './settings.js';

const TERMINAL_ONLY_TOOLS = ['AskUserQuestion', 'ExitPlanMode'];
const CHUNK_LENGTH = 3500;
const MAX_CHUNKS = 10;
const POLL_INTERVAL_MS = 1000;
const SEND_BUDGET_MS = 40000;
const HIDDEN_CHARACTERS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;

const revealHidden = (text) =>
  text.replace(HIDDEN_CHARACTERS, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);

export function describeRequest({ tool_name: toolName, tool_input: input = {}, cwd, agent_type: agentType }) {
  const { command, ...others } = input;
  const detail = typeof command === 'string'
    ? [command, Object.keys(others).length ? `其他参数: ${JSON.stringify(others, null, 2)}` : ''].filter(Boolean).join('\n\n')
    : JSON.stringify(input, null, 2);
  const header = ['Claude Code 请求权限', `工具: ${toolName}`, agentType && `子代理: ${agentType}`, `目录: ${cwd}`];
  return revealHidden(`${header.filter(Boolean).join('\n')}\n\n${detail}`);
}

const decision = (allow) => ({
  hookSpecificOutput: {
    hookEventName: 'PermissionRequest',
    decision: allow ? { behavior: 'allow' } : { behavior: 'deny', message: '用户在飞书上拒绝了这次操作' },
  },
});

export async function decidePermission(payload, {
  dataDir,
  env,
  run,
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  isListening = isSessionListening,
  pollIntervalMs = POLL_INTERVAL_MS,
}) {
  const sessionId = payload.session_id;
  const bot = findSessionBot(dataDir, sessionId, isListening);
  if (bot === undefined) return undefined;
  const settings = resolveSettings(env, dataDir, bot);
  if (!settings.phoneApproval || !settings.ownerOpenId) return undefined;
  if (TERMINAL_ONLY_TOOLS.includes(payload.tool_name)) return undefined;

  const sendDeadline = now() + SEND_BUDGET_MS;
  const sender = createSender({ larkCliBin: settings.larkCliBin, profile: bot, run, sleep, remainingMs: () => sendDeadline - now() });
  const lifetimeMs = settings.approvalSeconds * 1000;
  const directory = botDir(dataDir, bot);
  const code = openRequest(directory, { sessionId, lifetimeMs, now: now() });
  const send = (text, index) =>
    sender.send({ receiveId: settings.ownerOpenId, text, key: idempotencyKey(`${sessionId}|${code}|${now()}`, index), formats: ['--text'] });
  try {
    const chunks = splitText(describeRequest(payload), CHUNK_LENGTH);
    if (chunks.length > MAX_CHUNKS) {
      await send(`Claude Code 请求使用 ${payload.tool_name}，参数过长无法完整发送，请到终端确认。`, 0);
      return undefined;
    }
    const instruction = `回复“允许 ${code}”或“拒绝 ${code}”。${settings.approvalSeconds} 秒内有效，超时请到终端确认。`;
    for (const [index, text] of [...chunks, instruction].entries()) {
      if (!(await send(text, index))) return undefined;
    }
    const deadline = now() + lifetimeMs;
    while (now() < deadline && isListening(directory, sessionId)) {
      const verdict = readVerdict(directory, code);
      if (verdict) return typeof verdict.allow === 'boolean' ? decision(verdict.allow) : undefined;
      await sleep(pollIntervalMs);
    }
    return undefined;
  } finally {
    closeRequest(directory, code);
  }
}
