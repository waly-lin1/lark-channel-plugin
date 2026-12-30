import { MessageDeduplicator } from './message-deduplicator.js';
import { splitText } from './text-chunker.js';

const CHANNEL_METHOD = 'notifications/claude/channel';
const PERMISSION_VERDICT_METHOD = 'notifications/claude/channel/permission';
const PERMISSION_REPLY_PATTERN = /^\s*(y|yes|n|no)\s+([a-km-z]{5})\s*$/i;
const USER_SENDER_TYPE = 'user';
const MAX_PENDING_PERMISSIONS = 100;

export class ChannelBridge {
  constructor({ gateway, notifyClaude, allowedOpenIds, log, inbox }) {
    this.gateway = gateway;
    this.notifyClaude = notifyClaude;
    this.allowedOpenIds = new Set(allowedOpenIds);
    this.primaryOpenId = allowedOpenIds[0];
    this.log = log;
    this.inbox = inbox;
    this.deduplicator = new MessageDeduplicator();
    this.latestChatId = undefined;
    this.pendingPermissionIds = new Set();
  }

  async handleMessageEvent(event) {
    const { senderOpenId, senderType, messageId, chatId, text } = event;
    if (senderType !== USER_SENDER_TYPE) return;
    if (this.deduplicator.isDuplicate(messageId)) return;

    if (!this.allowedOpenIds.has(senderOpenId)) {
      await this.rejectUnauthorized(senderOpenId, chatId);
      return;
    }

    this.latestChatId = chatId;
    this.inbox?.append(event);
    const verdict = PERMISSION_REPLY_PATTERN.exec(text);
    if (verdict && this.pendingPermissionIds.has(verdict[2].toLowerCase())) {
      await this.forwardPermissionVerdict(verdict);
      return;
    }

    await this.notifyClaude(CHANNEL_METHOD, {
      content: text,
      meta: {
        sender: senderOpenId,
        chat_id: chatId,
        message_id: messageId,
      },
    });
  }

  async rejectUnauthorized(senderOpenId, chatId) {
    this.log(`rejected message from unauthorized open_id ${senderOpenId}`);
    await this.sendChunks(
      { receiveIdType: 'chat_id', receiveId: chatId },
      `未授权，你的 open_id 是 ${senderOpenId}，请让所有者加入白名单`,
    );
  }

  async forwardPermissionVerdict([, answer, requestId]) {
    const id = requestId.toLowerCase();
    this.pendingPermissionIds.delete(id);
    await this.notifyClaude(PERMISSION_VERDICT_METHOD, {
      request_id: id,
      behavior: answer.toLowerCase().startsWith('y') ? 'allow' : 'deny',
    });
  }

  async handlePermissionRequest({ request_id, tool_name, description, input_preview }) {
    if (this.pendingPermissionIds.size >= MAX_PENDING_PERMISSIONS) {
      this.pendingPermissionIds.clear();
    }
    this.pendingPermissionIds.add(request_id);
    await this.notify(
      `Claude 请求使用 ${tool_name}: ${description}\n${input_preview}\n\n` +
        `回复 "yes ${request_id}" 或 "no ${request_id}"`,
    );
  }

  async reply(text) {
    if (!this.latestChatId) {
      throw new Error('no authorized conversation yet; use notify instead');
    }
    await this.sendChunks({ receiveIdType: 'chat_id', receiveId: this.latestChatId }, text);
  }

  async notify(text) {
    if (!this.primaryOpenId) {
      throw new Error('LARK_ALLOWED_OPEN_IDS is empty; cannot notify');
    }
    await this.sendChunks({ receiveIdType: 'open_id', receiveId: this.primaryOpenId }, text);
  }

  async sendChunks(target, text) {
    for (const chunk of splitText(text)) {
      await this.gateway.sendText({ ...target, text: chunk });
    }
  }
}
