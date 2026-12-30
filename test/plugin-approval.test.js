import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { describe, it } from 'node:test';
import { answerRequest, openRequest, parseApprovalReply } from '../src/plugin/approvals.js';
import { dataFiles } from '../src/plugin/data-files.js';
import { wasRejected } from '../src/plugin/lark-sender.js';
import { decidePermission, describeRequest } from '../src/plugin/permission-request.js';
import { useTempDir } from './support/temp-dir.js';

const env = { CLAUDE_PLUGIN_OPTION_OWNER_OPEN_ID: 'ou_fakeowner', CLAUDE_PLUGIN_OPTION_PHONE_APPROVAL: 'true' };
const payload = { session_id: 's1', tool_name: 'Bash', tool_input: { command: 'rm -rf build', description: 'clean' }, cwd: '/w' };

describe('phone approval', () => {
  const temp = useTempDir();

  function decide({ answer, fail = false, request = payload, settings = env, listening = () => true } = {}) {
    const sent = [];
    let clock = 0;
    const run = async ({ stdinText }) => {
      if (fail) throw new Error('down');
      sent.push(stdinText);
      return '{"ok": true}';
    };
    const sleep = async (ms) => {
      clock += ms;
      const code = /P\d{6}/.exec(sent.at(-1) ?? '')?.[0];
      if (answer !== undefined && code) answerRequest(temp.dir, { code, sessionId: 's1', allow: answer, now: clock });
    };
    const result = decidePermission(request, { dataDir: temp.dir, env: settings, run, sleep, now: () => clock, isListening: listening });
    return result.then((output) => ({ output, sent }));
  }

  const leftovers = () => readdirSync(dataFiles(temp.dir).approvals);

  it('should_stay_out_of_the_way_unless_enabled_and_listening', async () => {
    for (const options of [
      { settings: { ...env, CLAUDE_PLUGIN_OPTION_PHONE_APPROVAL: 'false' } },
      { settings: { CLAUDE_PLUGIN_OPTION_OWNER_OPEN_ID: 'ou_fakeowner' } },
      { listening: () => false },
      { request: { ...payload, tool_name: 'AskUserQuestion' } },
    ]) {
      const { output, sent } = await decide({ answer: true, ...options });
      assert.equal(output, undefined);
      assert.equal(sent.length, 0);
    }
  });

  it('should_send_full_command_and_return_the_owner_verdict', async () => {
    const allowed = await decide({ answer: true });
    const denied = await decide({ answer: false });

    assert.ok(allowed.sent[0].includes('rm -rf build') && allowed.sent[0].includes('clean'));
    assert.equal(allowed.output.hookSpecificOutput.decision.behavior, 'allow');
    assert.equal(denied.output.hookSpecificOutput.decision.behavior, 'deny');
    assert.deepEqual(leftovers(), []);
  });

  it('should_fall_back_to_terminal_on_timeout_send_failure_or_stop', async () => {
    assert.equal((await decide()).output, undefined);
    assert.equal((await decide({ answer: true, fail: true })).output, undefined);
    let checks = 0;
    assert.equal((await decide({ listening: () => checks++ === 0 })).output, undefined);
    assert.deepEqual(leftovers(), []);
  });

  it('should_refuse_to_ask_when_arguments_cannot_be_shown_completely', async () => {
    const request = { ...payload, tool_name: 'Write', tool_input: { content: 'x'.repeat(40000) } };

    const { output, sent } = await decide({ answer: true, request });

    assert.equal(output, undefined);
    assert.equal(sent.length, 1);
    assert.match(sent[0], /到终端确认/);
  });

  it('should_split_long_arguments_without_truncating', async () => {
    const request = { ...payload, tool_input: { command: 'a'.repeat(8000) } };

    const { sent } = await decide({ answer: true, request });

    assert.equal(sent.slice(0, -1).join('').split('\n\n')[1], 'a'.repeat(8000));
  });

  it('should_reveal_hidden_characters', () => {
    assert.ok(describeRequest({ tool_name: 'Bash', tool_input: { command: 'ls \u202egpj' }, cwd: '/w' }).includes('\\u202e'));
  });

  it('should_reject_expired_or_foreign_answers', () => {
    const code = openRequest(temp.dir, { sessionId: 's1', lifetimeMs: 10, now: 0 });

    assert.equal(answerRequest(temp.dir, { code, sessionId: 's2', allow: true, now: 1 }), false);
    assert.equal(answerRequest(temp.dir, { code, sessionId: 's1', allow: true, now: 11 }), false);
    assert.equal(parseApprovalReply('允许我看看 P123456'), undefined);
    assert.equal(parseApprovalReply('yes 123456').code, undefined);
  });

  it('should_treat_only_server_refusals_as_safe_to_resend_differently', () => {
    const failure = (type) => ({ stderr: `warn\n${JSON.stringify({ error: { type } })}` });

    assert.equal(wasRejected(failure('api')), true);
    assert.equal(wasRejected(failure('network')), false);
    assert.equal(wasRejected(new Error('timeout')), false);
  });
});
