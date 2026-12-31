import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { openRequest, readVerdict } from '../src/plugin/approvals.js';
import { assertBotProfile } from '../src/plugin/bot-profile.js';
import { botDir, parseBotName } from '../src/plugin/bot.js';
import { handleHookEvent } from '../src/plugin/command-events.js';
import { dataFiles, readJson, writeJson } from '../src/plugin/data-files.js';
import { Listener } from '../src/plugin/listener.js';
import { decidePermission } from '../src/plugin/permission-request.js';
import {
  CHOICE_TICKET_LIFETIME_MS, claimBinding, issueTicket, readBinding, readTicket, TICKET_LIFETIME_MS, UNCHOSEN_BOT,
} from '../src/plugin/session-binding.js';
import { choiceInstructions } from '../src/plugin/listen-instructions.js';
import { resolveSettings } from '../src/plugin/settings.js';
import { pair } from '../src/plugin/setup.js';
import { reportStop } from '../src/plugin/stop-report.js';
import { useTempDir } from './support/temp-dir.js';

const DEFAULT_OWNER = 'ou_defaultowner';
const env = { CLAUDE_PLUGIN_OPTION_OWNER_OPEN_ID: DEFAULT_OWNER };
const PROFILES = JSON.stringify([
  { name: 'main', appId: 'cli_main', active: true, effective: true },
  { name: 'work', appId: 'cli_work', active: false },
  { name: 'play', appId: 'cli_play', active: false },
  { name: 'twin', appId: 'cli_main', active: false },
]);

function fakeCli() {
  const sends = [];
  const run = async ({ args, stdinText }) => {
    if (args[0] === 'profile') return PROFILES;
    sends.push({ args, text: stdinText });
    return '{"ok": true}';
  };
  return { sends, run };
}

const profileOf = ({ args }) => (args.includes('--profile') ? args[args.indexOf('--profile') + 1] : undefined);
const target = ({ args }) => args[args.indexOf('--as') + 3];

const listenEvent = (sessionId, bot) =>
  ({ hook_event_name: 'UserPromptExpansion', command_name: 'lark-channel:listen', command_args: bot, session_id: sessionId });

function pairBot(dataDir, bot) {
  const directory = botDir(dataDir, bot);
  mkdirSync(directory, { recursive: true });
  writeJson(dataFiles(directory).config, { ownerOpenId: `ou_${bot}owner` });
}

function setUpListener(dataDir, cli, serverPid = process.pid) {
  const gateways = [];
  const createGateway = (options) => {
    const gateway = {
      options,
      stopped: false,
      start(onEvent) {
        this.deliver = onEvent;
        options.onConsumerStatus('ready');
      },
      stop() {
        this.stopped = true;
      },
    };
    gateways.push(gateway);
    return gateway;
  };
  const listener = new Listener({ dataDir, env, log: () => {}, createGateway, serverPid, run: cli.run, bindingCheckIntervalMs: 5 });
  return { listener, gateways };
}

const incoming = (bot, text, messageId = 'om_1') => ({
  senderOpenId: `ou_${bot}owner`, senderType: 'user', messageId, chatId: `oc_${bot}`, chatType: 'p2p', messageType: 'text', text,
});

describe('bot names', () => {
  it('should_reject_names_unsafe_for_paths_or_command_lines', () => {
    for (const name of ['..', '../x', 'a/b', 'a\\b', 'a b', 'a;b', 'a&b', '-x', '"', 'Work', 'con', 'x'.repeat(33)]) {
      assert.throws(() => parseBotName(name), undefined, name);
      assert.throws(() => botDir('/data', name), undefined, name);
    }
    assert.equal(parseBotName(' work_2-b '), 'work_2-b');
    assert.equal(parseBotName(undefined), '');
  });

  it('should_explain_how_to_add_a_missing_profile', async () => {
    const { run } = fakeCli();

    await assert.rejects(() => assertBotProfile({ bin: 'x', bot: 'absent', run }), /没有名为 absent 的 profile.*add-bot/);
    await assert.rejects(() => assertBotProfile({ bin: 'x', bot: 'twin', run }), /同一个飞书应用/);
    await assertBotProfile({ bin: 'x', bot: 'work', run });
  });
});

describe('named bots', () => {
  const temp = useTempDir();

  it('should_block_listen_and_setup_with_an_unsafe_name', () => {
    for (const command of ['lark-channel:listen', 'lark-channel:setup']) {
      assert.throws(() => handleHookEvent({ command_name: command, command_args: '../up', session_id: 's1' }, temp.dir), /机器人名/);
    }
    assert.equal(existsSync(join(temp.dir, 'tickets')), false);
  });

  it('should_only_listen_to_the_bot_the_user_named', async () => {
    pairBot(temp.dir, 'work');
    pairBot(temp.dir, 'play');
    const { listener, gateways } = setUpListener(temp.dir, fakeCli());
    handleHookEvent(listenEvent('s1', 'work'), temp.dir);

    await assert.rejects(() => listener.start('s1', 'play'), /only be started by the user/);
    assert.equal(gateways.length, 0);
  });

  it('should_not_borrow_the_default_pairing', async () => {
    issueTicket(temp.dir, 's1', Date.now(), 'work');
    const { listener } = setUpListener(temp.dir, fakeCli());

    await assert.rejects(() => listener.start('s1', 'work'), /setup work/);
    assert.equal(resolveSettings(env, temp.dir, 'work').ownerOpenId, '');
  });

  it('should_keep_two_bots_apart_in_two_sessions', async () => {
    pairBot(temp.dir, 'work');
    pairBot(temp.dir, 'play');
    const cli = fakeCli();
    const work = setUpListener(temp.dir, cli, process.pid);
    const play = setUpListener(temp.dir, cli, process.ppid);
    handleHookEvent(listenEvent('s1', 'work'), temp.dir);
    handleHookEvent(listenEvent('s2', 'play'), temp.dir);
    await work.listener.start('s1', 'work');
    await play.listener.start('s2', 'play');

    await work.gateways[0].deliver(incoming('work', 'to work'));
    await play.gateways[0].deliver(incoming('play', 'to play', 'om_2'));
    await work.listener.reply('from work');
    await play.listener.notify('from play');

    assert.equal(work.gateways[0].options.profile, 'work');
    assert.equal(work.gateways[0].stopped, false);
    assert.equal(readJson(dataFiles(botDir(temp.dir, 'work')).inbox).text, 'to work');
    assert.equal(readJson(dataFiles(botDir(temp.dir, 'play')).inbox).text, 'to play');
    assert.equal(existsSync(dataFiles(temp.dir).inbox), false);
    assert.deepEqual(cli.sends.map((call) => [profileOf(call), target(call)]), [['work', 'oc_work'], ['play', 'ou_playowner']]);

    handleHookEvent({ command_name: 'lark-channel:stop', session_id: 's1' }, temp.dir);
    assert.equal(readBinding(botDir(temp.dir, 'work')), undefined);
    assert.equal(readBinding(botDir(temp.dir, 'play')).sessionId, 's2');
    work.listener.stop();
    play.listener.stop();
  });

  it('should_leave_the_previous_bot_when_a_session_switches', async () => {
    pairBot(temp.dir, 'work');
    const cli = fakeCli();
    const { listener, gateways } = setUpListener(temp.dir, cli);
    handleHookEvent(listenEvent('s1', ''), temp.dir);
    await listener.start('s1');
    handleHookEvent(listenEvent('s1', 'work'), temp.dir);
    await listener.start('s1', 'work');

    assert.equal(gateways[0].stopped, true);
    assert.equal(readBinding(temp.dir), undefined);
    assert.equal(readBinding(botDir(temp.dir, 'work')).sessionId, 's1');
    listener.stop();
    await listener.notify('after stop');
    assert.equal(profileOf(cli.sends.at(-1)), undefined);
    assert.equal(target(cli.sends.at(-1)), DEFAULT_OWNER);
  });

  it('should_report_and_ask_approval_through_the_bound_bot', async () => {
    pairBot(temp.dir, 'work');
    claimBinding(botDir(temp.dir, 'work'), 's1');
    const cli = fakeCli();
    let clock = 0;

    await reportStop({ session_id: 's1', last_assistant_message: 'done' }, { dataDir: temp.dir, env, run: cli.run, sleep: async () => {} });
    await decidePermission({ session_id: 's1', tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: '/w' }, {
      dataDir: temp.dir, env: { ...env, CLAUDE_PLUGIN_OPTION_PHONE_APPROVAL: 'true' }, run: cli.run,
      now: () => clock, sleep: async (ms) => (clock += ms),
    });

    assert.ok(cli.sends.length >= 3);
    assert.ok(cli.sends.every((call) => profileOf(call) === 'work' && target(call) === 'ou_workowner'));
    assert.ok(existsSync(dataFiles(botDir(temp.dir, 'work')).ledger));
    assert.equal(existsSync(dataFiles(temp.dir).ledger), false);
  });

  it('should_not_accept_an_approval_through_another_bot', async () => {
    pairBot(temp.dir, 'work');
    pairBot(temp.dir, 'play');
    const { listener, gateways } = setUpListener(temp.dir, fakeCli());
    handleHookEvent(listenEvent('s1', 'play'), temp.dir);
    await listener.start('s1', 'play');
    const code = openRequest(botDir(temp.dir, 'work'), { sessionId: 's1', lifetimeMs: 60000 });

    await gateways[0].deliver(incoming('play', `允许 ${code}`));

    assert.equal(readVerdict(botDir(temp.dir, 'work'), code), undefined);
    listener.stop();
  });

  it('should_pair_a_named_bot_through_its_profile', async () => {
    const spawned = [];
    const sent = [];
    const { EventEmitter } = await import('node:events');
    const spawn = (bin, args) => {
      spawned.push(args);
      const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
      setImmediate(() => child.stdout.emit('data', `${JSON.stringify({
        message_id: 'om_pair', chat_type: 'p2p', sender_id: 'ou_new', sender_type: 'user', message_type: 'text', content: '123456',
      })}\n`));
      return child;
    };
    const run = async (call) => (call.args[0] === 'profile' ? PROFILES : sent.push(call));

    await pair({ dataDir: temp.dir, bot: 'work', bin: 'lark-cli', code: '123456', spawn, run, killTree: () => {} });

    assert.equal(profileOf({ args: spawned[0] }), 'work');
    assert.equal(profileOf(sent[0]), 'work');
    assert.match(sent[0].stdinText, /listen work/);
    assert.equal(readJson(dataFiles(botDir(temp.dir, 'work')).config).ownerOpenId, 'ou_new');
    assert.equal(existsSync(dataFiles(temp.dir).config), false);
  });
});

describe('listen without a bot name', () => {
  const temp = useTempDir();
  const unpairedEnv = {};

  function bareListen(sessionId = 's1', serverEnv = env) {
    const { listener, gateways } = setUpListener(temp.dir, fakeCli());
    listener.env = serverEnv;
    handleHookEvent(listenEvent(sessionId, ''), temp.dir);
    return { listener, gateways };
  }

  it('should_start_the_only_paired_bot_without_asking', async () => {
    pairBot(temp.dir, 'work');
    const { listener, gateways } = bareListen('s1', unpairedEnv);

    const result = await listener.listen('s1');

    assert.equal(result.bot, 'work');
    assert.equal(gateways[0].options.profile, 'work');
    listener.stop();
  });

  it('should_offer_paired_bots_with_their_state_before_listening', async () => {
    pairBot(temp.dir, 'work');
    pairBot(temp.dir, 'play');
    mkdirSync(botDir(temp.dir, 'unpaired'), { recursive: true });
    claimBinding(botDir(temp.dir, 'work'), 'other', process.ppid);
    const { listener, gateways } = bareListen();

    const { choices } = await listener.listen('s1');

    assert.deepEqual(choices, [
      { bot: '', listener: 'none' }, { bot: 'play', listener: 'none' }, { bot: 'work', listener: 'other' },
    ]);
    assert.match(choiceInstructions(choices), /1\. 默认机器人 · 空闲 \(bot: ""\)[\s\S]*3\. work · 其他会话占用 \(bot: "work"\)/);
    assert.equal(gateways.length, 0);
    assert.equal(readBinding(botDir(temp.dir, 'work')).sessionId, 'other');
  });

  it('should_tell_the_chosen_default_bot_apart_from_no_choice', async () => {
    pairBot(temp.dir, 'work');
    const { listener, gateways } = bareListen();
    await listener.listen('s1');

    assert.ok((await listener.listen('s1')).choices);
    const chosen = await listener.listen('s1', '');

    assert.equal(chosen.bot, '');
    assert.equal(gateways[0].options.profile, '');
    listener.stop();
  });

  it('should_not_take_over_a_bot_before_the_list_was_offered', async () => {
    claimBinding(temp.dir, 'other', process.ppid);
    const { listener, gateways } = bareListen();

    const { choices } = await listener.listen('s1', '');

    assert.deepEqual(choices, [{ bot: '', listener: 'other' }]);
    assert.equal(gateways.length, 0);
    assert.equal(readBinding(temp.dir).sessionId, 'other');
    await listener.listen('s1', '');
    assert.equal(readBinding(temp.dir).sessionId, 's1');
    listener.stop();
  });

  it('should_treat_a_bot_of_this_session_as_available', async () => {
    claimBinding(temp.dir, 's1');
    const { listener } = bareListen();

    assert.equal((await listener.listen('s1')).bot, '');
    listener.stop();
  });

  it('should_ask_for_setup_when_nothing_is_paired', async () => {
    const { listener, gateways } = bareListen('s1', unpairedEnv);

    await assert.rejects(() => listener.listen('s1'), /lark-channel:setup/);
    assert.equal(gateways.length, 0);
  });

  it('should_skip_the_choice_when_the_user_named_a_bot', async () => {
    pairBot(temp.dir, 'work');
    claimBinding(botDir(temp.dir, 'work'), 'other', process.ppid);
    const { listener } = setUpListener(temp.dir, fakeCli());
    handleHookEvent(listenEvent('s1', 'work'), temp.dir);

    assert.equal((await listener.listen('s1', 'work')).bot, 'work');
    assert.equal(readBinding(botDir(temp.dir, 'work')).sessionId, 's1');
    listener.stop();
  });

  it('should_give_the_user_longer_to_choose_than_to_start_a_named_bot', () => {
    issueTicket(temp.dir, 's1', 0, UNCHOSEN_BOT);
    issueTicket(temp.dir, 's2', 0, 'work');

    assert.ok(readTicket(temp.dir, 's1', TICKET_LIFETIME_MS + 1));
    assert.equal(readTicket(temp.dir, 's1', CHOICE_TICKET_LIFETIME_MS + 1), undefined);
    assert.equal(readTicket(temp.dir, 's2', TICKET_LIFETIME_MS + 1), undefined);
  });
});
