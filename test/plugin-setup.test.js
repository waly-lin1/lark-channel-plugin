import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, it } from 'node:test';
import { dataFiles, readJson } from '../src/plugin/data-files.js';
import { claimBinding } from '../src/plugin/session-binding.js';
import { checkPrerequisites, pair, pairingCode } from '../src/plugin/setup.js';
import { useTempDir } from './support/temp-dir.js';

function consumerEmitting(...events) {
  return () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    setImmediate(() => events.forEach((event) => child.stdout.emit('data', `${JSON.stringify(event)}\n`)));
    return child;
  };
}

const message = (sender, content) => ({
  message_id: `om_${sender}`, chat_type: 'p2p', sender_id: sender, sender_type: 'user', message_type: 'text', content,
});

describe('setup', () => {
  const temp = useTempDir();

  it('should_pair_only_the_sender_of_the_code', async () => {
    const sent = [];

    await pair({
      dataDir: temp.dir, bin: 'lark-cli', savedBin: '', code: '123456', killTree: () => {},
      spawn: consumerEmitting(message('ou_stranger', 'hello'), message('ou_owner', ' 123456 ')),
      run: async (call) => sent.push(call),
    });

    assert.deepEqual(readJson(dataFiles(temp.dir).config), { ownerOpenId: 'ou_owner' });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].args[5], 'ou_owner');
  });

  it('should_send_nothing_when_no_code_arrives', async () => {
    const sent = [];

    await assert.rejects(() => pair({
      dataDir: temp.dir, bin: 'lark-cli', code: '123456', killTree: () => {}, timeoutMs: 20,
      spawn: consumerEmitting(message('ou_stranger', '000000')), run: async (call) => sent.push(call),
    }), /配对码/);
    assert.equal(sent.length, 0);
    assert.equal(readJson(dataFiles(temp.dir).config), undefined);
  });

  it('should_refuse_to_consume_while_a_session_is_listening', async () => {
    claimBinding(temp.dir, 's1');

    await assert.rejects(() => pair({ dataDir: temp.dir, bin: 'x', code: '1', spawn: () => assert.fail('spawned') }), /监听/);
  });

  it('should_report_failed_preconditions_without_echoing_output', async () => {
    const results = await checkPrerequisites({
      bin: 'lark-cli',
      run: async ({ args }) => args.includes('--dry-run')
        ? JSON.stringify({ data: { decision: { preconditions: [{ name: 'scopes_granted', status: 'missing' }] } } })
        : 'cli_secretappid',
    });

    assert.deepEqual(results.at(-1), { name: 'scopes_granted', ok: false });
    assert.ok(!JSON.stringify(results).includes('cli_secretappid'));
  });

  it('should_stop_checking_when_cli_is_missing', async () => {
    const results = await checkPrerequisites({ bin: 'x', run: async () => { throw new Error('ENOENT'); } });

    assert.equal(results.length, 2);
  });

  it('should_generate_six_digit_codes', () => {
    assert.match(pairingCode(), /^\d{6}$/);
  });
});
