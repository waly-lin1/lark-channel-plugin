import { killProcessTree } from './process-tree.js';
import { assertOpenPlatformId, profileArgs, runLarkCli, spawnLarkCli } from './lark-cli-runner.js';

const RECEIVE_EVENT_KEY = 'im.message.receive_v1';
const RESTART_DELAY_MS = 5000;
const CONSUMER_READY_MARKER = '[event] ready';
const POLL_OVERLAP_MS = 60000;
const MAX_REMEMBERED_SENT_IDS = 500;
const OPEN_ID_PREFIX = 'ou_';
const USER_SENDER_TYPE = 'user';
const TEXT_MESSAGE_TYPE = 'text';

export function parseConsumeLine(line) {
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (!event.message_id) return undefined;
  return {
    senderOpenId: event.sender_id,
    senderType: event.sender_type,
    messageId: event.message_id,
    chatId: event.chat_id,
    chatType: event.chat_type,
    messageType: event.message_type,
    text: event.message_type === TEXT_MESSAGE_TYPE ? event.content : `[${event.message_type}] ${event.content}`,
  };
}

export function parseSentMessageId(stdout) {
  const output = JSON.parse(stdout);
  return output.data?.message_id ?? output.message_id;
}

export function parsePolledMessages(stdout, selfOpenId) {
  const output = JSON.parse(stdout);
  const messages = output.data?.messages ?? output.messages ?? [];
  return messages
    .filter((message) => !message.deleted && message.msg_type === TEXT_MESSAGE_TYPE)
    .map((message) => ({
      senderOpenId: selfOpenId,
      senderType: USER_SENDER_TYPE,
      messageId: message.message_id,
      chatId: selfOpenId,
      text: message.content,
    }));
}

export class LarkCliGateway {
  constructor({ bin, identity, profile, selfOpenId, pollIntervalMs, spawn, killOptions, onConsumerStatus }, log) {
    this.onConsumerStatus = onConsumerStatus;
    this.killOptions = killOptions;
    this.bin = bin;
    this.identity = identity;
    this.profile = profile;
    this.selfOpenId = selfOpenId;
    this.pollIntervalMs = pollIntervalMs;
    this.spawn = spawn;
    this.log = log;
    this.sentMessageIds = new Set();
    this.stopped = false;
    this.consumer = undefined;
    this.timer = undefined;
  }

  start(onMessageEvent) {
    this.onMessageEvent = onMessageEvent;
    if (this.identity === 'bot') this.startConsumer();
    else this.startPolling();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    if (this.consumer?.pid) killProcessTree(this.consumer.pid, this.killOptions);
    else this.consumer?.kill();
  }

  startConsumer() {
    const args = ['event', 'consume', RECEIVE_EVENT_KEY, '--as', 'bot', ...profileArgs(this.profile)];
    const child = spawnLarkCli(this.bin, args, this.spawn);
    this.consumer = child;
    let pending = '';
    child.stdout.on('data', (chunk) => {
      pending += chunk;
      const lines = pending.split('\n');
      pending = lines.pop();
      lines.forEach((line) => this.deliver(parseConsumeLine(line)));
    });
    child.stderr.on('data', (chunk) => {
      const output = String(chunk);
      if (output.includes(CONSUMER_READY_MARKER)) this.onConsumerStatus?.('ready');
      this.log(`lark-cli: ${output.trim().slice(0, 300)}`);
    });
    child.on('error', (error) => {
      this.onConsumerStatus?.('exited');
      this.log(`lark-cli event consume failed to start: ${error.message}`);
    });
    child.on('close', (code) => {
      if (this.stopped) return;
      this.onConsumerStatus?.('exited');
      this.log(`lark-cli event consume exited with code ${code}; restarting in ${RESTART_DELAY_MS}ms`);
      this.timer = setTimeout(() => this.startConsumer(), RESTART_DELAY_MS);
      this.timer.unref();
    });
  }

  startPolling() {
    this.pollSince = new Date();
    const poll = async () => {
      try {
        await this.pollOnce();
      } catch (error) {
        this.log(`poll failed: ${error.message}`);
      }
      if (this.stopped) return;
      this.timer = setTimeout(poll, this.pollIntervalMs);
      this.timer.unref();
    };
    poll();
  }

  async pollOnce() {
    const startedAt = new Date();
    const since = new Date(this.pollSince.getTime() - POLL_OVERLAP_MS).toISOString();
    assertOpenPlatformId(this.selfOpenId);
    const stdout = await runLarkCli({
      bin: this.bin,
      spawn: this.spawn,
      args: [
        'im', '+chat-messages-list', '--as', 'user', '--user-id', this.selfOpenId,
        '--order', 'asc', '--start', since, '--no-reactions', '--format', 'json', ...profileArgs(this.profile),
      ],
    });
    this.pollSince = startedAt;
    for (const event of parsePolledMessages(stdout, this.selfOpenId)) {
      if (!this.sentMessageIds.has(event.messageId)) await this.deliver(event);
    }
  }

  async deliver(event) {
    if (!event) return;
    try {
      await this.onMessageEvent(event);
    } catch (error) {
      this.log(`message handler failed: ${error.message}`);
    }
  }

  async sendText({ receiveId, text }) {
    assertOpenPlatformId(receiveId);
    const targetFlag = receiveId.startsWith(OPEN_ID_PREFIX) ? '--user-id' : '--chat-id';
    const stdout = await runLarkCli({
      bin: this.bin,
      spawn: this.spawn,
      args: ['im', '+messages-send', '--as', this.identity, targetFlag, receiveId, '--text', '-', ...profileArgs(this.profile)],
      stdinText: text,
    });
    this.rememberSentMessage(stdout);
  }

  rememberSentMessage(stdout) {
    try {
      this.sentMessageIds.add(parseSentMessageId(stdout));
    } catch {
      this.log('could not read message_id from lark-cli send output');
    }
    if (this.sentMessageIds.size > MAX_REMEMBERED_SENT_IDS) {
      this.sentMessageIds.delete(this.sentMessageIds.values().next().value);
    }
  }
}
