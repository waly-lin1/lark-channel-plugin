import { createHash } from 'node:crypto';
import { assertOpenPlatformId, profileArgs, runLarkCli } from '../lark-cli-runner.js';

export const MIN_SEND_WINDOW_MS = 3000;
const SEND_TIMEOUT_MS = 15000;
const SEND_RETRY_DELAY_MS = 2000;
const IDEMPOTENCY_KEY_LENGTH = 32;
const SENT_OK = /"ok":\s*true/;
const OPEN_ID_PREFIX = 'ou_';
const REJECTED_ERROR_TYPES = ['api', 'validation', 'config', 'authentication', 'authorization'];

export function idempotencyKey(deliveryId, chunkIndex) {
  return createHash('sha256').update(`${deliveryId}|${chunkIndex}`).digest('hex').slice(0, IDEMPOTENCY_KEY_LENGTH);
}

export function wasRejected(error) {
  const envelope = /\{[\s\S]*\}/.exec(error.stderr ?? '');
  if (!envelope) return false;
  try {
    return REJECTED_ERROR_TYPES.includes(JSON.parse(envelope[0]).error?.type);
  } catch {
    return false;
  }
}

export function createSender({ larkCliBin, profile, run = runLarkCli, sleep, remainingMs }) {
  const attempt = async ({ receiveId, text, key }, format) => {
    const timeoutMs = Math.min(SEND_TIMEOUT_MS, remainingMs() - 500);
    if (timeoutMs < 1000) return { ok: false };
    const targetFlag = receiveId.startsWith(OPEN_ID_PREFIX) ? '--user-id' : '--chat-id';
    try {
      const stdout = await run({
        bin: larkCliBin,
        args: ['im', '+messages-send', '--as', 'bot', targetFlag, receiveId, '--idempotency-key', key, format, '-', ...profileArgs(profile)],
        stdinText: text,
        timeoutMs,
      });
      return { ok: SENT_OK.test(stdout) };
    } catch (error) {
      return { ok: false, rejected: wasRejected(error) };
    }
  };

  const sendOnce = async ({ formats, ...message }) => {
    assertOpenPlatformId(message.receiveId);
    for (const format of formats) {
      const result = await attempt(message, format);
      if (result.ok) return true;
      if (!result.rejected || remainingMs() < MIN_SEND_WINDOW_MS) return false;
    }
    return false;
  };

  return {
    sendOnce,
    async send(message) {
      if (await sendOnce(message)) return true;
      if (remainingMs() < SEND_RETRY_DELAY_MS + MIN_SEND_WINDOW_MS) return false;
      await sleep(SEND_RETRY_DELAY_MS);
      return sendOnce(message);
    },
  };
}
