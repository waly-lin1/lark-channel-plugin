import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addBot } from '../src/plugin/add-bot.js';
import { describeChoices, listBotChoices } from '../src/plugin/bot-choices.js';
import { botDir } from '../src/plugin/bot.js';
import { formatCheck } from '../src/plugin/setup.js';
import { dataFiles, writeJson } from '../src/plugin/data-files.js';
import { claimBinding } from '../src/plugin/session-binding.js';
import { useTempDir } from './support/temp-dir.js';

const profiles = (...list) => async () => JSON.stringify(list);
const main = { name: 'cli_mainappid', appId: 'cli_mainappid', active: true };

describe('bot choices', () => {
  const temp = useTempDir();

  it('should_list_the_default_bot_and_named_profiles_with_their_state', async () => {
    writeJson(dataFiles(botDir(temp.dir, 'work')).config, { ownerOpenId: 'ou_owner' });
    claimBinding(botDir(temp.dir, 'work'), 's1');

    const choices = await listBotChoices({
      dataDir: temp.dir, sessionId: 's1', bin: 'x', run: profiles(main, { name: 'work', appId: 'cli_work' }),
    });
    const text = describeChoices(choices).join('\n');

    assert.deepEqual(choices.map(({ bot, paired, listener }) => [bot, paired, listener]),
      [['', false, 'none'], ['work', true, 'this']]);
    assert.match(text, /1\. 默认机器人 · 未配对[\s\S]*2\. work · 已配对 · 本会话监听中[\s\S]*3\. 添加机器人/);
    assert.ok(!/cli_|ou_/.test(text));
  });

  it('should_not_offer_profiles_that_cannot_be_used_as_a_bot_name', async () => {
    const choices = await listBotChoices({
      dataDir: temp.dir, bin: 'x',
      run: profiles(main, { name: 'cli_otherappid', appId: 'cli_otherappid' }, { name: 'My Bot', appId: 'cli_b' }),
    });

    assert.equal(choices.length, 1);
  });
});

describe('add bot', () => {
  const input = { bin: 'x', name: 'work', brand: 'lark', appId: 'cli_abc123', secret: 's3cret' };
  const recording = (calls, listed = [main]) => async (call) => {
    calls.push(call);
    return JSON.stringify(listed);
  };

  it('should_pass_the_secret_only_through_stdin', async () => {
    const calls = [];

    await addBot({ ...input, run: recording(calls) });

    const added = calls.at(-1);
    assert.deepEqual(added.args,
      ['profile', 'add', '--name', 'work', '--app-id', 'cli_abc123', '--brand', 'lark', '--app-secret-stdin']);
    assert.equal(added.stdinText, 's3cret');
  });

  it('should_reject_values_that_could_reach_the_shell', async () => {
    const run = async () => assert.fail('called');

    for (const bad of [{ name: 'a&b' }, { appId: 'cli_a&calc' }, { brand: 'x' }, { secret: '' }, { name: 'cli_abc' }]) {
      await assert.rejects(() => addBot({ ...input, ...bad, run }));
    }
  });

  it('should_not_overwrite_an_existing_profile', async () => {
    const calls = [];

    await assert.rejects(() => addBot({ ...input, run: recording(calls, [{ name: 'work' }]) }), /已经有/);
    assert.equal(calls.length, 1);
  });

  it('should_hide_the_secret_in_cli_errors', async () => {
    const run = async ({ args }) => {
      if (args[1] === 'list') return '[]';
      throw new Error('bad secret s3cret for cli_abc123');
    };

    await assert.rejects(() => addBot({ ...input, run }), (error) => !/s3cret|cli_abc123/.test(error.message));
  });
});

describe('check output', () => {
  it('should_explain_failed_checks_in_plain_words', () => {
    assert.equal(formatCheck({ name: 'scopes_granted', ok: true }), 'OK   scopes_granted');
    assert.match(formatCheck({ name: 'credentials_available', ok: false }), /^FAIL credentials_available：.*App Secret/);
    assert.match(formatCheck({ name: 'console_event_published', ok: false }), /im\.message\.receive_v1/);
    assert.equal(formatCheck({ name: 'profile x: 原因', ok: false }), 'FAIL profile x: 原因');
  });
});
