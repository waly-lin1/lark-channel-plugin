import { randomUUID } from 'node:crypto';
import { ChannelBridge } from '../channel-bridge.js';
import { InboxWriter } from '../inbox-writer.js';
import { LarkCliGateway } from '../lark-cli-gateway.js';
import { MessageDeduplicator } from '../message-deduplicator.js';
import { answerRequest, hasPendingRequest, parseApprovalReply } from './approvals.js';
import { assertBotProfile } from './bot-profile.js';
import { botDir, commandSuffix, DEFAULT_BOT, parseBotName } from './bot.js';
import { dataFiles } from './data-files.js';
import { createSender, idempotencyKey } from './lark-sender.js';
import { listPairedBots } from './paired-bots.js';
import {
  claimBinding,
  markChoicesOffered,
  readBinding,
  readTicket,
  redeemTicket,
  releaseBindingOfServer,
  releaseServerBindings,
  releaseSessionBindings,
  UNCHOSEN_BOT,
} from './session-binding.js';
import { resolveSettings } from './settings.js';

const BINDING_CHECK_INTERVAL_MS = 1000;
const READY_TIMEOUT_MS = 15000;
const SEND_BUDGET_MS = 30000;

const notConfigured = (bot) => new Error(`owner open_id is not configured; run /lark-channel:setup${commandSuffix(bot)} first`);

export class Listener {
  constructor({
    dataDir,
    env,
    log,
    createGateway = (options) => new LarkCliGateway(options, log),
    serverPid = process.pid,
    readyTimeoutMs = READY_TIMEOUT_MS,
    bindingCheckIntervalMs = BINDING_CHECK_INTERVAL_MS,
    run,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  }) {
    Object.assign(this, { dataDir, env, log, createGateway, serverPid, readyTimeoutMs, bindingCheckIntervalMs, run, sleep });
    this.approvalReplies = new MessageDeduplicator();
    this.consumer = undefined;
    this.bridge = undefined;
    this.watcher = undefined;
    this.bot = DEFAULT_BOT;
    this.botDir = dataDir;
  }

  async listen(sessionId, requestedBot) {
    const ticket = readTicket(this.dataDir, sessionId);
    const userMustChoose = ticket?.bot === UNCHOSEN_BOT;
    const userHasChosen = ticket?.offered && typeof requestedBot === 'string';
    if (!userMustChoose || userHasChosen) return this.startChosen(sessionId, parseBotName(requestedBot));

    const choices = listPairedBots({ env: this.env, dataDir: this.dataDir, sessionId });
    if (!choices.length) throw new Error('还没有配对任何机器人，先运行 /lark-channel:setup');
    const [only] = choices;
    if (choices.length === 1 && only.listener !== 'other') return this.startChosen(sessionId, only.bot);
    markChoicesOffered(this.dataDir, sessionId);
    return { choices };
  }

  async startChosen(sessionId, bot) {
    return { bot, settings: await this.start(sessionId, bot) };
  }

  async start(sessionId, requestedBot = DEFAULT_BOT) {
    const bot = parseBotName(requestedBot);
    if (!redeemTicket(this.dataDir, sessionId, Date.now(), bot)) {
      throw new Error(`listening can only be started by the user running /lark-channel:listen${commandSuffix(bot)} in this session`);
    }
    const settings = resolveSettings(this.env, this.dataDir, bot);
    if (!settings.ownerOpenId) throw notConfigured(bot);
    if (bot) await assertBotProfile({ bin: settings.larkCliBin, bot, run: this.run });
    this.stopConsumer();
    releaseSessionBindings(this.dataDir, sessionId);
    releaseServerBindings(this.dataDir, this.serverPid);
    this.bot = bot;
    this.botDir = botDir(this.dataDir, bot);
    claimBinding(this.botDir, sessionId, this.serverPid);
    try {
      await this.startConsumer(settings);
    } catch (error) {
      this.stop();
      throw error;
    }
    this.watcher = setInterval(() => this.stopIfUnbound(), this.bindingCheckIntervalMs);
    this.watcher.unref?.();
    return settings;
  }

  startConsumer(settings) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('lark-cli event consume did not become ready')), this.readyTimeoutMs);
      const settle = (status) => {
        clearTimeout(timer);
        if (status === 'ready') resolve();
        else reject(new Error('lark-cli event consume exited; run /lark-channel:setup to diagnose'));
      };
      this.consumer = this.createGateway({
        bin: settings.larkCliBin,
        identity: 'bot',
        profile: this.bot,
        selfOpenId: settings.ownerOpenId,
        onConsumerStatus: settle,
      });
      this.bridge = this.createBridge(settings);
      const { bridge, botDir: directory } = this;
      this.consumer.start((event) => this.receive(bridge, directory, event));
    });
  }

  createBridge(settings) {
    const inbox = new InboxWriter({ file: dataFiles(this.botDir).inbox, log: this.log });
    return new ChannelBridge({
      gateway: this.textGateway(settings, this.bot),
      notifyClaude: async () => {},
      allowedOpenIds: [settings.ownerOpenId],
      log: this.log,
      inbox,
    });
  }

  async receive(bridge, directory, event) {
    if (!this.ownsBinding(directory) || !bridge.inbox.accepts(event)) return;
    if (await this.consumeApprovalReply(bridge, directory, event)) return;
    await bridge.handleMessageEvent(event);
  }

  async consumeApprovalReply(bridge, directory, { senderOpenId, senderType, messageId, text }) {
    if (senderType !== 'user' || senderOpenId !== bridge.primaryOpenId) return false;
    const reply = parseApprovalReply(text);
    if (!reply) return false;
    const { sessionId } = readBinding(directory);
    if (!reply.code && !hasPendingRequest(directory, sessionId)) return false;
    if (this.approvalReplies.isDuplicate(messageId)) return true;
    let answer = '请带上审批编号回复，例如“允许 P123456”';
    if (reply.code) {
      answer = answerRequest(directory, { ...reply, sessionId })
        ? `已收到：${reply.allow ? '允许' : '拒绝'} ${reply.code}`
        : `审批请求 ${reply.code} 已失效，未做任何操作`;
    }
    await bridge.notify(answer);
    return true;
  }

  ownsBinding(directory = this.botDir) {
    return readBinding(directory)?.serverPid === this.serverPid;
  }

  stopIfUnbound() {
    if (!this.ownsBinding()) this.stopConsumer();
  }

  stopConsumer() {
    clearInterval(this.watcher);
    this.consumer?.stop();
    this.consumer = undefined;
  }

  stop() {
    this.stopConsumer();
    releaseBindingOfServer(this.botDir, this.serverPid);
  }

  textGateway({ larkCliBin }, bot) {
    return {
      sendText: async ({ receiveId, text }) => {
        const deadline = Date.now() + SEND_BUDGET_MS;
        const sender = createSender({ larkCliBin, profile: bot, run: this.run, sleep: this.sleep, remainingMs: () => deadline - Date.now() });
        const sent = await sender.send({ receiveId, text, key: idempotencyKey(randomUUID(), 0), formats: ['--text'] });
        if (!sent) throw new Error('lark message was not confirmed as sent');
      },
    };
  }

  async notify(text) {
    const bot = this.consumer && this.ownsBinding() ? this.bot : DEFAULT_BOT;
    const settings = resolveSettings(this.env, this.dataDir, bot);
    if (!settings.ownerOpenId) throw notConfigured(bot);
    const bridge = new ChannelBridge({
      gateway: this.textGateway(settings, bot),
      notifyClaude: async () => {},
      allowedOpenIds: [settings.ownerOpenId],
      log: this.log,
    });
    await bridge.notify(text);
  }

  async reply(text) {
    if (!this.consumer || !this.bridge) {
      throw new Error('this session is not listening; use notify instead');
    }
    await this.bridge.reply(text);
  }
}
