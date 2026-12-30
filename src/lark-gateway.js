import * as lark from '@larksuiteoapi/node-sdk';

const RESTART_DELAY_MS = 5000;
const WS_PING_TIMEOUT_SECONDS = 120;
const WS_HANDSHAKE_TIMEOUT_MS = 15000;

const TEXT_MESSAGE_TYPE = 'text';

export function normalizeSdkEvent({ sender, message }) {
  return {
    senderOpenId: sender?.sender_id?.open_id,
    senderType: sender?.sender_type,
    messageId: message.message_id,
    chatId: message.chat_id,
    chatType: message.chat_type,
    messageType: message.message_type,
    text: extractText(message),
  };
}

function extractText(message) {
  if (message.message_type !== TEXT_MESSAGE_TYPE) {
    return `[unsupported ${message.message_type} message]`;
  }
  try {
    return JSON.parse(message.content).text ?? '';
  } catch {
    return '';
  }
}

export class LarkGateway {
  constructor({ appId, appSecret, domain }, log) {
    this.log = log;
    const sdkDomain = domain === 'feishu' ? lark.Domain.Feishu : lark.Domain.Lark;
    this.credentials = { appId, appSecret, domain: sdkDomain };
    this.client = new lark.Client({ ...this.credentials, loggerLevel: lark.LoggerLevel.error });
  }

  start(onMessageEvent) {
    const eventDispatcher = new lark.EventDispatcher({}).register({
      'im.message.receive_v1': async (data) => {
        try {
          await onMessageEvent(normalizeSdkEvent(data));
        } catch (error) {
          this.log(`message handler failed: ${error.message}`);
        }
      },
    });
    this.connect(eventDispatcher);
  }

  connect(eventDispatcher) {
    const wsClient = new lark.WSClient({
      ...this.credentials,
      autoReconnect: true,
      loggerLevel: lark.LoggerLevel.error,
      handshakeTimeoutMs: WS_HANDSHAKE_TIMEOUT_MS,
      wsConfig: { pingTimeout: WS_PING_TIMEOUT_SECONDS },
      onReady: () => this.log('lark websocket connected'),
      onReconnecting: () => this.log('lark websocket reconnecting'),
      onReconnected: () => this.log('lark websocket reconnected'),
      onError: (error) => {
        this.log(`lark websocket gave up: ${error.message}; restarting in ${RESTART_DELAY_MS}ms`);
        wsClient.close();
        setTimeout(() => this.connect(eventDispatcher), RESTART_DELAY_MS).unref();
      },
    });
    Promise.resolve(wsClient.start({ eventDispatcher })).catch((error) => {
      this.log(`lark websocket start failed: ${error.message}`);
    });
  }

  async sendText({ receiveIdType, receiveId, text }) {
    await this.client.im.message.create({
      params: { receive_id_type: receiveIdType },
      data: {
        receive_id: receiveId,
        msg_type: 'text',
        content: JSON.stringify({ text }),
      },
    });
  }
}
