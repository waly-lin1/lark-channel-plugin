import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { ChannelBridge } from '../src/channel-bridge.js';
import { loadConfig } from '../src/config.js';
import { InboxWriter } from '../src/inbox-writer.js';
import { parseConsumeLine } from '../src/lark-cli-gateway.js';

const OWNER = 'ou_owner_secretid';
const STRANGER = 'ou_stranger';
const CHAT_ID = 'oc_chat_secretid';
const MESSAGE_ID = 'om_message_secretid';

function consumeLine({ openId = OWNER, messageId = MESSAGE_ID, messageType = 'text', content = 'hello', chatType = 'p2p' } = {}) {
  return JSON.stringify({
    message_id: messageId, chat_id: CHAT_ID, chat_type: chatType,
    sender_id: openId, sender_type: 'user', message_type: messageType, content,
  });
}

describe('InboxWriter via ChannelBridge', () => {
  let dir;
  let file;
  let logs;
  let bridge;
  const readLines = () => readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  const feed = (line) => bridge.handleMessageEvent(parseConsumeLine(line));

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'lark-inbox-'));
    file = join(dir, 'nested', 'inbox.ndjson');
    logs = [];
    bridge = new ChannelBridge({
      gateway: { sendText: async () => {} },
      notifyClaude: async () => {},
      allowedOpenIds: [OWNER],
      log: (line) => logs.push(line),
      inbox: new InboxWriter({ file, log: (line) => logs.push(line), now: () => new Date('2026-12-28T00:00:00Z') }),
    });
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('should_append_text_line_and_create_directory_when_message_accepted', async () => {
    await feed(consumeLine({ content: 'status?' }));

    const [entry] = readLines();
    assert.deepEqual(Object.keys(entry), ['ts', 'text', 'msg']);
    assert.equal(entry.ts, '2026-12-28T00:00:00.000Z');
    assert.equal(entry.text, 'status?');
    assert.match(entry.msg, /^[0-9a-f]{10}$/);
  });

  it('should_not_write_when_sender_not_allowed', async () => {
    await feed(consumeLine({ openId: STRANGER }));

    assert.equal(existsSync(file), false);
  });

  it('should_write_once_when_message_id_repeats', async () => {
    await feed(consumeLine());
    await feed(consumeLine());

    assert.equal(readLines().length, 1);
  });

  it('should_truncate_with_ellipsis_when_text_exceeds_limit', async () => {
    await feed(consumeLine({ content: 'a'.repeat(2500) }));

    const [entry] = readLines();
    assert.equal(entry.text, 'a'.repeat(2000) + '…');
  });

  it('should_write_placeholder_when_message_is_not_text', async () => {
    await feed(consumeLine({ messageType: 'image', content: '[Image: img_secret]' }));

    assert.equal(readLines()[0].text, '[non-text message type=image]');
  });

  it('should_keep_readable_body_when_message_is_post', async () => {
    const body = [
      'Release plan',
      'see [the doc](https://example.com/a?b=1)',
      '- first',
      '- second',
      '',
      '```PHP',
      'echo 1;',
      '```',
    ].join('\n');

    await feed(consumeLine({ messageType: 'post', content: body }));

    assert.equal(readLines()[0].text, body);
  });

  it('should_keep_only_names_when_post_mentions_people', async () => {
    const content = `<at user_id="${OWNER}">Alice</at> <at user_id="all"></at> @${OWNER} @Bob`;

    await feed(consumeLine({ messageType: 'post', content }));

    assert.equal(readLines()[0].text, '@Alice @所有人 @某人 @Bob');
  });

  it('should_replace_resources_with_placeholders_when_post_has_attachments', async () => {
    const content = [
      'shot ![Image](img_v3_fake-key)',
      '[Media: file_v3_fake]',
      '<file key="file_v3_fake" name="report.pdf"/>',
      '<folder key="file_v3_fake2"/>',
    ].join('\n');

    await feed(consumeLine({ messageType: 'post', content }));

    assert.equal(readLines()[0].text, [
      'shot [图片: 网关未下载，此处无法查看]',
      '[视频: 网关未下载，此处无法查看]',
      '[文件 report.pdf: 网关未下载，此处无法查看]',
      '[文件夹: 网关未下载，此处无法查看]',
    ].join('\n'));
  });

  it('should_truncate_post_when_text_exceeds_limit', async () => {
    await feed(consumeLine({ messageType: 'post', content: 'a'.repeat(2500) }));

    assert.equal(readLines()[0].text, 'a'.repeat(2000) + '…');
  });

  it('should_skip_when_chat_is_not_p2p', async () => {
    await feed(consumeLine({ chatType: 'group' }));

    assert.equal(existsSync(file), false);
  });

  it('should_rotate_to_dot_one_when_file_exceeds_one_megabyte', async () => {
    await feed(consumeLine({ messageId: 'om_1' }));
    writeFileSync(file, 'x'.repeat(1024 * 1024 + 1));

    await feed(consumeLine({ messageId: 'om_2', content: 'fresh' }));

    assert.equal(statSync(`${file}.1`).size, 1024 * 1024 + 1);
    const lines = readLines();
    assert.equal(lines.length, 1);
    assert.equal(lines[0].text, 'fresh');
  });

  it('should_not_contain_any_identifier_when_line_written', async () => {
    await feed(consumeLine());
    await feed(consumeLine({ messageId: 'om_2', messageType: 'image' }));

    const raw = readFileSync(file, 'utf8');
    for (const secret of [OWNER, CHAT_ID, MESSAGE_ID, 'om_2', 'ou_', 'oc_', 'om_']) {
      assert.equal(raw.includes(secret), false, secret);
    }
  });

  it('should_only_log_when_write_fails', async () => {
    writeFileSync(join(dir, 'nested'), 'blocker');

    await feed(consumeLine());

    assert.equal(logs.length, 1);
    assert.match(logs[0], /inbox write failed/);
  });
});

describe('inbox wiring', () => {
  it('should_leave_inbox_disabled_when_env_not_set', () => {
    const config = loadConfig({ LARK_TRANSPORT: 'cli', LARK_CLI_IDENTITY: 'bot' });

    assert.equal(config.inboxFile, undefined);
  });

  it('should_not_write_anything_when_bridge_has_no_inbox', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lark-inbox-'));
    const bridge = new ChannelBridge({
      gateway: { sendText: async () => {} }, notifyClaude: async () => {}, allowedOpenIds: [OWNER], log: () => {},
    });

    await bridge.handleMessageEvent(parseConsumeLine(consumeLine()));

    assert.deepEqual(readdirSync(dir), []);
    rmSync(dir, { recursive: true, force: true });
  });

  it('should_read_inbox_file_from_env_when_set', () => {
    const config = loadConfig({ LARK_TRANSPORT: 'cli', LARK_CLI_IDENTITY: 'bot', LARK_INBOX_FILE: '/x/inbox.ndjson' });

    assert.equal(config.inboxFile, '/x/inbox.ndjson');
  });
});

describe('loadConfig inbound switch', () => {
  const base = { LARK_TRANSPORT: 'cli', LARK_CLI_IDENTITY: 'bot' };

  it('should_enable_inbound_when_env_not_set', () => {
    assert.equal(loadConfig(base).inbound, true);
  });

  it('should_disable_inbound_when_env_is_0_or_false', () => {
    assert.equal(loadConfig({ ...base, LARK_INBOUND: '0' }).inbound, false);
    assert.equal(loadConfig({ ...base, LARK_INBOUND: 'false' }).inbound, false);
  });

  it('should_keep_inbound_enabled_when_env_is_1', () => {
    assert.equal(loadConfig({ ...base, LARK_INBOUND: '1' }).inbound, true);
  });
});
