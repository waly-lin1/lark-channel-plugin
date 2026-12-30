import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { dataFiles } from '../src/plugin/data-files.js';
import { splitMarkdown, toLarkMarkdown } from '../src/plugin/markdown.js';
import { COMPLETION_NOTICE, reportStop } from '../src/plugin/stop-report.js';
import { readLastTurn, tailMatches } from '../src/plugin/transcript.js';
import { quoteForShell, runLarkCli } from '../src/lark-cli-runner.js';
import { EventEmitter } from 'node:events';
import { useTempDir } from './support/temp-dir.js';

const OWNER = 'ou_fakeowner';
const full = { CLAUDE_PLUGIN_OPTION_OWNER_OPEN_ID: OWNER, CLAUDE_PLUGIN_OPTION_RETURN_CONTENT: 'full' };
const notice = { CLAUDE_PLUGIN_OPTION_OWNER_OPEN_ID: OWNER };

function fakeRun({ failing = () => false, failureType = 'network' } = {}) {
  const sent = [];
  const run = async ({ args, stdinText }) => {
    if (failing(args)) throw Object.assign(new Error('send failed'), { stderr: JSON.stringify({ ok: false, error: { type: failureType } }) });
    sent.push({ args, text: stdinText });
    return '{"ok": true}';
  };
  return { sent, run };
}

describe('reportStop', () => {
  const temp = useTempDir();
  const report = (cli, env, message, extra = {}) =>
    reportStop({ session_id: 's1', last_assistant_message: message }, {
      dataDir: temp.dir, env, run: cli.run, sleep: async () => {}, isListening: (_, id) => id === 's1', ...extra,
    });

  it('should_do_nothing_for_a_session_that_is_not_listening', async () => {
    const cli = fakeRun();

    assert.equal(await report(cli, full, 'secret', { isListening: () => false }), 'not listening');
    assert.equal(cli.sent.length, 0);
    assert.deepEqual(readdirSync(temp.dir), []);
  });

  it('should_send_only_the_fixed_notice_by_default', async () => {
    const cli = fakeRun();

    await report(cli, notice, 'secret answer');

    assert.deepEqual(cli.sent.map((call) => call.text), [COMPLETION_NOTICE]);
    assert.deepEqual(cli.sent[0].args.slice(0, 6), ['im', '+messages-send', '--as', 'bot', '--user-id', OWNER]);
  });

  it('should_notify_again_for_the_next_turn', async () => {
    const cli = fakeRun();

    await report(cli, notice, 'first');
    await report(cli, notice, 'second');

    assert.equal(cli.sent.length, 2);
  });

  it('should_send_whole_answer_once_when_full', async () => {
    const cli = fakeRun();

    assert.equal(await report(cli, full, '* item\n```js\ncode\n```'), 'sent');
    assert.equal(await report(cli, full, '* item\n```js\ncode\n```'), 'duplicate');
    assert.deepEqual(cli.sent.map((call) => call.text), ['- item\n```js\ncode\n```']);
  });

  it('should_stay_silent_on_rearm_marker', async () => {
    const cli = fakeRun();

    assert.equal(await report(cli, full, '[rearm] ok'), 'silent');
    assert.equal(cli.sent.length, 0);
  });

  it('should_fall_back_to_plain_text_when_markdown_fails', async () => {
    const cli = fakeRun({ failing: (args) => args.includes('--markdown'), failureType: 'api' });

    assert.equal(await report(cli, full, 'hello'), 'sent');
    assert.ok(cli.sent[0].args.includes('--text'));
  });

  it('should_retry_an_uncertain_send_the_same_way_with_the_same_key', async () => {
    const attempts = [];
    const run = async ({ args }) => {
      attempts.push(args);
      throw Object.assign(new Error('timed out'), { timedOut: true });
    };

    await report({ run }, full, 'maybe delivered');
    await report({ run }, full, '[rearm]');
    const cli = fakeRun();
    await report(cli, full, 'next');

    const keyOf = (args) => args[args.indexOf('--idempotency-key') + 1];
    assert.equal(attempts.length, 2);
    assert.ok(attempts.every((args) => args.includes('--markdown')));
    assert.deepEqual(new Set([...attempts, cli.sent[0].args].map(keyOf)).size, 1);
    assert.ok(keyOf(attempts[0]).length <= 50);
    assert.notEqual(keyOf(cli.sent[1].args), keyOf(attempts[0]));
  });

  it('should_queue_failed_chunks_and_flush_them_next_time', async () => {
    assert.equal(await report(fakeRun({ failing: () => true }), full, 'lost'), 'queued');
    assert.equal(readdirSync(dataFiles(temp.dir).outbox).length, 1);

    const cli = fakeRun();
    await report(cli, full, 'next');

    assert.deepEqual(cli.sent.map((call) => call.text), ['lost', 'next']);
    assert.equal(readdirSync(dataFiles(temp.dir).outbox).length, 0);
  });

  it('should_keep_log_free_of_content_and_ids', async () => {
    await report(fakeRun(), full, 'private words');

    const log = readFileSync(dataFiles(temp.dir).reportLog, 'utf8');
    assert.ok(!log.includes('private') && !log.includes(OWNER));
  });

  it('should_collect_every_assistant_text_of_the_current_turn', async () => {
    const transcript = join(temp.dir, 't.jsonl');
    const assistant = (text) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
    writeFileSync(transcript, [
      JSON.stringify({ type: 'user', message: { content: 'old question' } }),
      assistant('old answer'),
      JSON.stringify({ type: 'user', message: { content: 'question' } }),
      assistant('step one'),
      JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result' }] } }),
      assistant('final'),
      '',
    ].join('\n'));
    const cli = fakeRun();

    await reportStop({ session_id: 's1', last_assistant_message: 'final', transcript_path: transcript }, {
      dataDir: temp.dir, env: full, run: cli.run, sleep: async () => {}, isListening: () => true,
    });

    assert.equal(cli.sent[0].text, 'step one\n\nfinal');
    assert.deepEqual(readLastTurn(transcript).parts, ['step one', 'final']);
    assert.equal(tailMatches('a  final', 'final'), true);
  });
});

describe('markdown splitting', () => {
  it('should_repeat_table_header_in_every_chunk', () => {
    const table = ['| a | b |', '| - | - |', ...Array.from({ length: 20 }, (_, i) => `| ${i} | x |`)].join('\n');

    const chunks = splitMarkdown(table, 60);

    assert.ok(chunks.length > 1);
    assert.ok(chunks.every((chunk) => chunk.startsWith('| a | b |\n| - | - |') && chunk.length <= 60));
  });

  it('should_leave_code_untouched', () => {
    const code = '```sh\n* not a bullet\n\n\n\n# end\n```';

    assert.equal(toLarkMarkdown(`intro\n\n\n\n${code}\n* item`), `intro\n${code}\n- item`);
  });

  it('should_close_and_reopen_fences_across_chunks', () => {
    const lines = Array.from({ length: 30 }, (_, i) => (i % 7 === 0 ? '' : `echo ${i}`));
    const chunks = splitMarkdown(`before\n\n\`\`\`sh\n${lines.join('\n')}\n${'x'.repeat(150)}\n\`\`\`\nafter`, 80);

    assert.ok(chunks.length > 3);
    assert.ok(chunks.every((chunk) => chunk.length <= 80 && (chunk.match(/^```/gm) ?? []).length % 2 === 0));
    const body = chunks.join('\n').split('\n').filter((line) => !/^(```(sh)?|before|after)?$/.test(line)).join('');
    assert.equal(body, lines.join('') + 'x'.repeat(150));
  });

  it('should_close_an_unterminated_fence', () => {
    assert.equal(toLarkMarkdown('```js\nrun()'), '```js\nrun()\n```');
  });

  it('should_keep_bold_lines_untouched', () => {
    assert.equal(toLarkMarkdown('**bold**\n* item\n\n\n\nend'), '**bold**\n- item\n\nend');
  });
});

describe('lark-cli runner', () => {
  it('should_quote_binary_paths_with_spaces_only_for_shell_launch', () => {
    assert.equal(quoteForShell('C:\\Program Files\\lark-cli.cmd', true), '"C:\\Program Files\\lark-cli.cmd"');
    assert.equal(quoteForShell('/opt/a b/lark-cli', false), '/opt/a b/lark-cli');
  });

  it('should_kill_and_reject_when_timeout_elapses', async () => {
    const child = Object.assign(new EventEmitter(), { pid: 7, stdout: new EventEmitter(), stderr: new EventEmitter() });
    child.stdin = Object.assign(new EventEmitter(), { end: () => {} });
    const killed = [];

    await assert.rejects(
      () => runLarkCli({ bin: 'x', args: [], timeoutMs: 5, spawn: () => child, killTree: (pid) => killed.push(pid) }),
      (error) => error.timedOut === true,
    );
    assert.deepEqual(killed, [7]);
  });
});
