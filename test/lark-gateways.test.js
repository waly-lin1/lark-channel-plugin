import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, it } from 'node:test';
import { loadConfig } from '../src/config.js';
import { LarkCliGateway, parseConsumeLine, parsePolledMessages } from '../src/lark-cli-gateway.js';
import { normalizeSdkEvent } from '../src/lark-gateway.js';

const SELF = 'ou_self';

function fakeSpawn({ stdout = '', code = 0 } = {}) {
  const calls = [];
  const spawn = (bin, args) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = Object.assign(new EventEmitter(), {
      end: (text) => {
        call.stdinText = text;
        setImmediate(() => {
          child.stdout.emit('data', stdout);
          child.emit('close', code);
        });
      },
    });
    child.kill = () => {};
    const call = { bin, args };
    calls.push(call);
    return child;
  };
  return { spawn, calls };
}

function gateway(spawn, identity = 'user') {
  return new LarkCliGateway({ bin: 'lark-cli', identity, selfOpenId: SELF, pollIntervalMs: 1000, spawn }, () => {});
}

describe('normalizeSdkEvent', () => {
  it('should_extract_text_from_text_message', () => {
    const event = normalizeSdkEvent({
      sender: { sender_id: { open_id: 'ou_a' }, sender_type: 'user' },
      message: { message_id: 'om_1', chat_id: 'oc_1', message_type: 'text', content: '{"text":"hi"}' },
    });

    assert.deepEqual(event, { senderOpenId: 'ou_a', senderType: 'user', messageId: 'om_1', chatId: 'oc_1', chatType: undefined, messageType: 'text', text: 'hi' });
  });

  it('should_mark_non_text_message_as_unsupported', () => {
    const event = normalizeSdkEvent({
      sender: { sender_id: { open_id: 'ou_a' }, sender_type: 'user' },
      message: { message_id: 'om_1', chat_id: 'oc_1', message_type: 'image', content: '{}' },
    });

    assert.equal(event.text, '[unsupported image message]');
  });
});

describe('parseConsumeLine', () => {
  it('should_map_ndjson_event_to_normalized_event', () => {
    const line = JSON.stringify({ message_id: 'om_1', chat_id: 'oc_1', sender_id: 'ou_a', sender_type: 'user', message_type: 'text', content: 'hi' });

    assert.deepEqual(parseConsumeLine(line), {
      senderOpenId: 'ou_a', senderType: 'user', messageId: 'om_1', chatId: 'oc_1', chatType: undefined, messageType: 'text', text: 'hi',
    });
  });

  it('should_return_undefined_when_line_is_not_json', () => {
    assert.equal(parseConsumeLine('[event] ready'), undefined);
  });
});

describe('parsePolledMessages', () => {
  it('should_keep_only_live_text_messages_as_self_sender', () => {
    const stdout = JSON.stringify({
      ok: true,
      data: { messages: [
        { message_id: 'om_1', msg_type: 'text', content: 'a' },
        { message_id: 'om_2', msg_type: 'image', content: 'b' },
        { message_id: 'om_3', msg_type: 'text', content: 'c', deleted: true },
      ] },
    });

    const events = parsePolledMessages(stdout, SELF);

    assert.deepEqual(events.map((event) => [event.messageId, event.senderOpenId, event.senderType]), [['om_1', SELF, 'user']]);
  });
});

describe('LarkCliGateway', () => {
  it('should_send_text_via_stdin_to_user_id_as_configured_identity', async () => {
    const { spawn, calls } = fakeSpawn({ stdout: '{"ok":true,"data":{"message_id":"om_sent"}}' });

    await gateway(spawn).sendText({ receiveIdType: 'open_id', receiveId: SELF, text: 'a b; rm -rf /' });

    assert.deepEqual(calls[0].args, ['im', '+messages-send', '--as', 'user', '--user-id', SELF, '--text', '-']);
    assert.equal(calls[0].stdinText, 'a b; rm -rf /');
  });

  it('should_use_chat_id_flag_for_oc_ids', async () => {
    const { spawn, calls } = fakeSpawn({ stdout: '{}' });

    await gateway(spawn, 'bot').sendText({ receiveIdType: 'chat_id', receiveId: 'oc_1', text: 'x' });

    assert.deepEqual(calls[0].args.slice(2, 6), ['--as', 'bot', '--chat-id', 'oc_1']);
  });

  it('should_notify_open_id_as_bot_when_identity_is_bot', async () => {
    const { spawn, calls } = fakeSpawn({ stdout: '{}' });

    await gateway(spawn, 'bot').sendText({ receiveIdType: 'open_id', receiveId: SELF, text: 'x' });

    assert.deepEqual(calls[0].args, ['im', '+messages-send', '--as', 'bot', '--user-id', SELF, '--text', '-']);
  });

  it('should_reject_ids_that_could_inject_shell_when_sending', async () => {
    const { spawn, calls } = fakeSpawn();

    await assert.rejects(() => gateway(spawn).sendText({ receiveId: 'oc_1 & calc', text: 'x' }), /invalid chat or user id/);
    assert.equal(calls.length, 0);
  });

  it('should_reject_non_zero_exit_when_cli_fails', async () => {
    const { spawn } = fakeSpawn({ code: 3 });

    await assert.rejects(() => gateway(spawn).sendText({ receiveId: SELF, text: 'x' }), /code 3/);
  });

  it('should_skip_own_sent_messages_when_polling', async () => {
    const send = fakeSpawn({ stdout: '{"ok":true,"data":{"message_id":"om_sent"}}' });
    const target = gateway(send.spawn);
    await target.sendText({ receiveId: SELF, text: 'from claude' });
    const list = fakeSpawn({
      stdout: JSON.stringify({ data: { messages: [
        { message_id: 'om_sent', msg_type: 'text', content: 'from claude' },
        { message_id: 'om_user', msg_type: 'text', content: 'from waly' },
      ] } }),
    });
    target.spawn = list.spawn;
    target.pollSince = new Date();
    const received = [];
    target.onMessageEvent = async (event) => received.push(event.text);

    await target.pollOnce();

    assert.deepEqual(received, ['from waly']);
    assert.ok(list.calls[0].args.includes('--user-id'));
  });

  it('should_deliver_consumed_events_when_identity_is_bot', async () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    const calls = [];
    const target = gateway((bin, args) => (calls.push(args), child), 'bot');
    const received = [];

    target.start(async (event) => received.push(event.text));
    child.stdout.emit('data', '{"message_id":"om_1","sender_id":"ou_a","sender_type":"user","message_type":"text","content":"he');
    child.stdout.emit('data', 'llo"}\n');
    target.stop();

    assert.deepEqual(calls[0], ['event', 'consume', 'im.message.receive_v1', '--as', 'bot']);
    assert.deepEqual(received, ['hello']);
  });
});

describe('loadConfig cli transport', () => {
  it('should_not_require_app_credentials_when_transport_is_cli', () => {
    const config = loadConfig({ LARK_TRANSPORT: 'cli', LARK_ALLOWED_OPEN_IDS: SELF });

    assert.equal(config.cliIdentity, 'user');
    assert.equal(config.pollIntervalMs, 5000);
  });

  it('should_require_own_open_id_when_identity_is_user', () => {
    assert.throws(() => loadConfig({ LARK_TRANSPORT: 'cli' }), /LARK_ALLOWED_OPEN_IDS/);
  });

  it('should_reject_unknown_transport', () => {
    assert.throws(() => loadConfig({ LARK_TRANSPORT: 'x' }), /LARK_TRANSPORT/);
  });
});
