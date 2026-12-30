import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { closeRequest, openRequest, readVerdict } from '../src/plugin/approvals.js';
import { handleHookEvent } from '../src/plugin/command-events.js';
import { dataFiles, readJson } from '../src/plugin/data-files.js';
import { listenInstructions } from '../src/plugin/listen-instructions.js';
import { Listener } from '../src/plugin/listener.js';
import { claimBinding, isSessionListening, issueTicket, readBinding, redeemTicket, TICKET_LIFETIME_MS } from '../src/plugin/session-binding.js';
import { resolveSettings } from '../src/plugin/settings.js';
import { useTempDir } from './support/temp-dir.js';

const OWNER = 'ou_fakeowner';
const env = { CLAUDE_PLUGIN_OPTION_OWNER_OPEN_ID: OWNER };

function fakeGateways({ status = 'ready' } = {}) {
  const created = [];
  const createGateway = (options) => {
    const gateway = {
      options,
      sent: [],
      stopped: false,
      start(onEvent) {
        this.deliver = onEvent;
        options.onConsumerStatus(status);
      },
      stop() {
        this.stopped = true;
      },
      async sendText(message) {
        this.sent.push(message);
      },
    };
    created.push(gateway);
    return gateway;
  };
  return { created, createGateway };
}

const event = (overrides = {}) => ({
  senderOpenId: OWNER, senderType: 'user', messageId: 'om_1', chatId: 'oc_1', chatType: 'p2p', messageType: 'text', text: 'hi', ...overrides,
});

describe('session tickets and hook events', () => {
  const temp = useTempDir();

  it('should_issue_ticket_only_for_the_listen_command', () => {
    handleHookEvent({ hook_event_name: 'UserPromptExpansion', command_name: 'other:listen', session_id: 's1' }, temp.dir);
    assert.equal(redeemTicket(temp.dir, 's1'), false);

    handleHookEvent({ hook_event_name: 'UserPromptExpansion', command_name: 'lark-channel:listen', session_id: 's1' }, temp.dir);
    assert.equal(redeemTicket(temp.dir, 's2'), false);
    assert.equal(redeemTicket(temp.dir, 's1'), true);
    assert.equal(redeemTicket(temp.dir, 's1'), false);
  });

  it('should_reject_expired_or_path_like_tickets', () => {
    issueTicket(temp.dir, 's1', 0);
    assert.equal(redeemTicket(temp.dir, 's1', TICKET_LIFETIME_MS + 1), false);
    assert.equal(issueTicket(temp.dir, '../../escape'), false);
  });

  it('should_release_only_own_session_on_stop_command_and_session_end', () => {
    claimBinding(temp.dir, 's1');
    handleHookEvent({ hook_event_name: 'SessionEnd', session_id: 'other' }, temp.dir);
    assert.ok(readBinding(temp.dir));
    handleHookEvent({ hook_event_name: 'SessionEnd', session_id: 's1' }, temp.dir);
    assert.equal(readBinding(temp.dir), undefined);

    claimBinding(temp.dir, 's1');
    handleHookEvent({ hook_event_name: 'UserPromptExpansion', command_name: 'lark-channel:stop', session_id: 'other' }, temp.dir);
    assert.ok(readBinding(temp.dir));
    handleHookEvent({ hook_event_name: 'UserPromptExpansion', command_name: 'lark-channel:stop', session_id: 's1' }, temp.dir);
    assert.equal(readBinding(temp.dir), undefined);
  });

  it('should_treat_binding_of_dead_server_as_not_listening', () => {
    claimBinding(temp.dir, 's1', 4242);
    const dead = () => { throw Object.assign(new Error('gone'), { code: 'ESRCH' }); };

    assert.equal(isSessionListening(temp.dir, 's1', dead), false);
    assert.equal(isSessionListening(temp.dir, 's1', () => true), true);
    assert.equal(isSessionListening(temp.dir, 's2', () => true), false);
  });
});

describe('Listener', () => {
  const temp = useTempDir();
  const sends = [];
  const run = async ({ args, stdinText }) => {
    sends.push({ args, text: stdinText });
    return '{"ok": true}';
  };
  const listener = (gateways, extra = {}) =>
    new Listener({ dataDir: temp.dir, env, log: () => {}, createGateway: gateways.createGateway, bindingCheckIntervalMs: 5, run, ...extra });

  it('should_not_consume_without_a_ticket', async () => {
    const gateways = fakeGateways();

    await assert.rejects(() => listener(gateways).start('s1'), /only be started by the user/);
    assert.equal(gateways.created.length, 0);
  });

  it('should_ask_for_setup_when_owner_is_unknown', async () => {
    const gateways = fakeGateways();
    issueTicket(temp.dir, 's1');
    const target = new Listener({ dataDir: temp.dir, env: {}, log: () => {}, createGateway: gateways.createGateway });

    await assert.rejects(() => target.start('s1'), /setup/);
    assert.equal(readBinding(temp.dir), undefined);
  });

  it('should_write_only_owner_private_messages_to_inbox', async () => {
    const gateways = fakeGateways();
    issueTicket(temp.dir, 's1');
    const target = listener(gateways);
    await target.start('s1');

    await gateways.created[0].deliver(event());
    await gateways.created[0].deliver(event({ messageId: 'om_2', chatType: 'group', text: 'group' }));
    await gateways.created[0].deliver(event({ messageId: 'om_3', senderOpenId: 'ou_stranger', text: 'stranger' }));
    await target.reply('ok');
    target.stop();

    const inbox = readJson(dataFiles(temp.dir).inbox);
    assert.equal(inbox.text, 'hi');
    assert.deepEqual(sends.at(-1).args.slice(4, 7), ['--chat-id', 'oc_1', '--idempotency-key']);
    assert.equal(readBinding(temp.dir), undefined);
  });

  it('should_keep_approval_replies_out_of_the_inbox', async () => {
    const gateways = fakeGateways();
    issueTicket(temp.dir, 's1');
    const target = listener(gateways);
    await target.start('s1');
    const code = openRequest(temp.dir, { sessionId: 's1', lifetimeMs: 60000 });
    const deliver = (text, messageId, extra) => gateways.created[0].deliver(event({ text, messageId, ...extra }));
    sends.length = 0;

    await deliver('允许 ' + code, 'om_stranger', { senderOpenId: 'ou_stranger', chatType: 'group' });
    assert.equal(readVerdict(temp.dir, code), undefined);
    await deliver('允许', 'om_bare');
    assert.equal(readVerdict(temp.dir, code), undefined);
    await deliver('允许 ' + code, 'om_yes');
    await deliver('拒绝 ' + code, 'om_again');
    assert.deepEqual(readVerdict(temp.dir, code), { allow: true });
    closeRequest(temp.dir, code);
    await deliver('y ' + code.toLowerCase(), 'om_late');

    assert.equal(readVerdict(temp.dir, code), undefined);
    assert.equal(readJson(dataFiles(temp.dir).inbox), undefined);
    assert.match(sends.at(-1).text, /已失效/);
    await deliver('yes', 'om_chat');
    assert.equal(readJson(dataFiles(temp.dir).inbox).text, 'yes');
    target.stop();
  });

  it('should_stop_consuming_when_another_session_takes_over', async () => {
    const first = fakeGateways();
    const second = fakeGateways();
    issueTicket(temp.dir, 's1');
    issueTicket(temp.dir, 's2');
    const a = listener(first, { serverPid: process.pid });
    const b = listener(second, { serverPid: process.ppid });
    await a.start('s1');
    await b.start('s2');
    await first.created[0].deliver(event({ text: 'late' }));
    await new Promise((resolve) => setTimeout(resolve, 30));

    assert.equal(first.created[0].stopped, true);
    assert.equal(readJson(dataFiles(temp.dir).inbox), undefined);
    a.stop();
    assert.equal(readBinding(temp.dir).sessionId, 's2');
    b.stop();
  });

  it('should_release_binding_when_consumer_cannot_start', async () => {
    const gateways = fakeGateways({ status: 'exited' });
    issueTicket(temp.dir, 's1');

    await assert.rejects(() => listener(gateways).start('s1'), /exited/);
    assert.equal(readBinding(temp.dir), undefined);
    assert.equal(gateways.created[0].stopped, true);
  });
});

describe('settings and instructions', () => {
  const temp = useTempDir();

  it('should_default_to_notice_and_prefer_options_over_saved_config', () => {
    writeFileSync(dataFiles(temp.dir).config, JSON.stringify({ ownerOpenId: 'ou_saved', larkCliBin: '/saved/lark-cli' }));

    assert.deepEqual(resolveSettings({ CLAUDE_PLUGIN_OPTION_LARK_CLI_PATH: '${user_config.lark_cli_path}' }, temp.dir), {
      ownerOpenId: 'ou_saved', larkCliBin: '/saved/lark-cli', returnContent: 'notice', phoneApproval: false, approvalSeconds: 120,
    });
    assert.equal(resolveSettings({ ...env, CLAUDE_PLUGIN_OPTION_RETURN_CONTENT: 'full' }, temp.dir).ownerOpenId, OWNER);
  });

  it('should_build_quoted_forward_slash_commands', () => {
    const text = listenInstructions({ pluginRoot: 'C:\\a b\\plugin', dataDir: 'C:\\data', sessionId: 's1', returnContent: 'full' });

    assert.ok(text.includes('node "C:/a b/plugin/scripts/lark-wait.js" --data "C:/data" --session s1 --reset\n'));
    assert.match(text, /Do not call reply/);
  });
});
