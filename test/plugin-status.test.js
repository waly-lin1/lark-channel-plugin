import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { botDir } from '../src/plugin/bot.js';
import { dataFiles, writeJson } from '../src/plugin/data-files.js';
import { claimBinding } from '../src/plugin/session-binding.js';
import { describeStatus, pairedMessage, readStatus } from '../src/plugin/setup.js';
import { useTempDir } from './support/temp-dir.js';

const DEAD_SERVER_PID = 2 ** 30;

describe('setup status', () => {
  const temp = useTempDir();
  const pairBot = (bot) => writeJson(dataFiles(botDir(temp.dir, bot)).config, { ownerOpenId: 'ou_owner' });
  const status = (bot = 'work') => readStatus({ dataDir: temp.dir, bot, sessionId: 's1' });

  it('should_report_unpaired_when_no_owner_is_saved', () => {
    assert.deepEqual(status(), { paired: false, listener: 'none', otherBot: undefined });
  });

  it('should_tell_this_session_from_another_one', () => {
    pairBot('work');
    claimBinding(botDir(temp.dir, 'work'), 's1');
    assert.equal(status().listener, 'this');

    claimBinding(botDir(temp.dir, 'work'), 's2');
    assert.equal(status().listener, 'other');
  });

  it('should_ignore_a_binding_whose_server_has_exited', () => {
    claimBinding(botDir(temp.dir, 'work'), 's1', DEAD_SERVER_PID);

    assert.equal(status().listener, 'none');
  });

  it('should_name_the_other_bot_this_session_listens_to', () => {
    pairBot('work');
    claimBinding(temp.dir, 's1');

    assert.equal(status().otherBot, '');
    assert.match(describeStatus(status(), { bot: 'work' }).join('\n'), /默认机器人/);
  });

  it('should_give_the_next_command_and_the_return_mode', () => {
    const text = describeStatus({ paired: true, listener: 'none' }, { bot: 'work', returnContent: '' }).join('\n');

    assert.match(text, /\/lark-channel:listen work/);
    assert.match(text, /notice/);
    assert.ok(!text.includes('ou_'));
  });

  it('should_say_listening_is_still_required_after_pairing', () => {
    assert.match(pairedMessage('work'), /还差一步[\s\S]*\/lark-channel:listen work[\s\S]*full/);
  });
});
