import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { ChannelBridge } from '../src/channel-bridge.js';
import { loadConfig } from '../src/config.js';
import { MAX_CHUNK_LENGTH, splitText } from '../src/text-chunker.js';

const OWNER = 'ou_owner';
const SECOND_OWNER = 'ou_second';
const STRANGER = 'ou_stranger';

function textEvent({ openId = OWNER, messageId = 'om_1', chatId = 'oc_1', text = 'hello', senderType = 'user' }) {
  return { senderOpenId: openId, senderType, messageId, chatId, text };
}

describe('ChannelBridge', () => {
  let sent;
  let claudeEvents;
  let logs;
  let bridge;

  beforeEach(() => {
    sent = [];
    claudeEvents = [];
    logs = [];
    bridge = new ChannelBridge({
      gateway: { sendText: async (message) => sent.push(message) },
      notifyClaude: async (method, params) => claudeEvents.push({ method, params }),
      allowedOpenIds: [OWNER, SECOND_OWNER],
      log: (line) => logs.push(line),
    });
  });

  it('should_push_channel_event_with_meta_when_sender_is_allowed', async () => {
    await bridge.handleMessageEvent(textEvent({ text: 'status?' }));

    assert.deepEqual(claudeEvents, [
      {
        method: 'notifications/claude/channel',
        params: { content: 'status?', meta: { sender: OWNER, chat_id: 'oc_1', message_id: 'om_1' } },
      },
    ]);
    assert.deepEqual(sent, []);
  });

  it('should_reject_and_reveal_open_id_when_sender_not_allowed', async () => {
    await bridge.handleMessageEvent(textEvent({ openId: STRANGER, chatId: 'oc_x' }));

    assert.deepEqual(claudeEvents, []);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].receiveId, 'oc_x');
    assert.match(sent[0].text, /未授权/);
    assert.ok(sent[0].text.includes(STRANGER));
    assert.equal(logs.length, 1);
  });

  it('should_reject_group_message_when_only_chat_is_known_but_sender_is_not_allowed', async () => {
    await bridge.handleMessageEvent(textEvent({ openId: STRANGER, chatId: 'oc_allowed_group' }));

    assert.deepEqual(claudeEvents, []);
  });

  it('should_ignore_message_when_sender_is_not_a_user', async () => {
    await bridge.handleMessageEvent(textEvent({ senderType: 'app' }));

    assert.deepEqual(claudeEvents, []);
    assert.deepEqual(sent, []);
  });

  it('should_process_once_when_same_message_id_redelivered', async () => {
    await bridge.handleMessageEvent(textEvent({}));
    await bridge.handleMessageEvent(textEvent({}));
    await bridge.handleMessageEvent(textEvent({ openId: STRANGER, messageId: 'om_2' }));
    await bridge.handleMessageEvent(textEvent({ openId: STRANGER, messageId: 'om_2' }));

    assert.equal(claudeEvents.length, 1);
    assert.equal(sent.length, 1);
  });

  it('should_throw_on_reply_when_no_authorized_conversation_yet', async () => {
    await assert.rejects(() => bridge.reply('hi'), /no authorized conversation/);
  });

  it('should_reply_to_latest_authorized_chat_by_chat_id', async () => {
    await bridge.handleMessageEvent(textEvent({ chatId: 'oc_1', messageId: 'om_1' }));
    await bridge.handleMessageEvent(textEvent({ openId: SECOND_OWNER, chatId: 'oc_2', messageId: 'om_2' }));
    await bridge.handleMessageEvent(textEvent({ openId: STRANGER, chatId: 'oc_3', messageId: 'om_3' }));
    sent.length = 0;

    await bridge.reply('line1\nline2');

    assert.deepEqual(sent, [{ receiveIdType: 'chat_id', receiveId: 'oc_2', text: 'line1\nline2' }]);
  });

  it('should_notify_first_allowed_user_by_open_id', async () => {
    await bridge.notify('done');

    assert.deepEqual(sent, [{ receiveIdType: 'open_id', receiveId: OWNER, text: 'done' }]);
  });

  it('should_throw_on_notify_when_allowlist_empty', async () => {
    const emptyBridge = new ChannelBridge({
      gateway: { sendText: async () => {} },
      notifyClaude: async () => {},
      allowedOpenIds: [],
      log: () => {},
    });

    await assert.rejects(() => emptyBridge.notify('x'), /empty/);
  });

  it('should_split_long_notify_into_multiple_messages', async () => {
    await bridge.notify('a'.repeat(MAX_CHUNK_LENGTH * 2 + 10));

    assert.equal(sent.length, 3);
    assert.ok(sent.every((message) => message.text.length <= MAX_CHUNK_LENGTH));
  });

  describe('permission relay', () => {
    const request = { request_id: 'abcde', tool_name: 'Bash', description: 'Run shell command', input_preview: '{"command":"ls"}' };

    it('should_send_prompt_to_owner_when_permission_requested', async () => {
      await bridge.handlePermissionRequest(request);

      assert.equal(sent[0].receiveId, OWNER);
      assert.match(sent[0].text, /yes abcde/);
      assert.match(sent[0].text, /no abcde/);
    });

    it('should_emit_allow_verdict_instead_of_chat_when_owner_answers_yes', async () => {
      await bridge.handlePermissionRequest(request);
      await bridge.handleMessageEvent(textEvent({ text: 'YES ABCDE' }));

      assert.deepEqual(claudeEvents, [
        { method: 'notifications/claude/channel/permission', params: { request_id: 'abcde', behavior: 'allow' } },
      ]);
    });

    it('should_emit_deny_verdict_when_owner_answers_no', async () => {
      await bridge.handlePermissionRequest(request);
      await bridge.handleMessageEvent(textEvent({ text: 'no abcde' }));

      assert.equal(claudeEvents[0].params.behavior, 'deny');
    });

    it('should_forward_as_chat_when_request_id_was_never_issued', async () => {
      await bridge.handleMessageEvent(textEvent({ text: 'yes abcde' }));

      assert.equal(claudeEvents[0].method, 'notifications/claude/channel');
    });

    it('should_not_accept_verdict_when_sender_not_allowed', async () => {
      await bridge.handlePermissionRequest(request);
      await bridge.handleMessageEvent(textEvent({ openId: STRANGER, text: 'yes abcde' }));

      assert.deepEqual(claudeEvents, []);
    });

    it('should_accept_verdict_only_once', async () => {
      await bridge.handlePermissionRequest(request);
      await bridge.handleMessageEvent(textEvent({ text: 'yes abcde', messageId: 'om_a' }));
      await bridge.handleMessageEvent(textEvent({ text: 'yes abcde', messageId: 'om_b' }));

      assert.equal(claudeEvents[0].method, 'notifications/claude/channel/permission');
      assert.equal(claudeEvents[1].method, 'notifications/claude/channel');
    });
  });
});

describe('splitText', () => {
  it('should_return_single_chunk_when_text_is_short', () => {
    assert.deepEqual(splitText('hi', 10), ['hi']);
  });

  it('should_prefer_newline_boundary_when_splitting', () => {
    assert.deepEqual(splitText('aaaa\nbbbb\ncccc', 9), ['aaaa\nbbbb', 'cccc']);
  });

  it('should_keep_all_content_when_no_newline_exists', () => {
    const chunks = splitText('x'.repeat(25), 10);

    assert.deepEqual(chunks.map((chunk) => chunk.length), [10, 10, 5]);
  });

  it('should_not_split_surrogate_pair', () => {
    const chunks = splitText('a'.repeat(9) + '😀' + 'b', 10);

    assert.equal(chunks.join(''), 'a'.repeat(9) + '😀' + 'b');
    assert.ok(chunks.every((chunk) => !/[\ud800-\udbff]$/.test(chunk)));
  });
});

describe('loadConfig', () => {
  const base = { LARK_APP_ID: 'id', LARK_APP_SECRET: 'secret' };

  it('should_default_to_lark_and_parse_allowlist', () => {
    const config = loadConfig({ ...base, LARK_ALLOWED_OPEN_IDS: ' ou_a, ou_b ,' });

    assert.equal(config.domain, 'lark');
    assert.deepEqual(config.allowedOpenIds, ['ou_a', 'ou_b']);
  });

  it('should_throw_when_credentials_missing', () => {
    assert.throws(() => loadConfig({}), /LARK_APP_ID/);
  });

  it('should_throw_when_domain_unknown', () => {
    assert.throws(() => loadConfig({ ...base, LARK_DOMAIN: 'other' }), /LARK_DOMAIN/);
  });

  it('should_not_leak_secret_in_error_message', () => {
    assert.throws(() => loadConfig({ LARK_APP_SECRET: 'topsecret' }), (error) => !error.message.includes('topsecret'));
  });
});
