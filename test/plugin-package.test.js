import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { bundleServer, BUNDLE_PATH } from '../scripts/build.js';
import { installFakeLarkCli } from './support/fake-lark-cli.js';
import { useTempDir } from './support/temp-dir.js';

const root = fileURLToPath(new URL('..', import.meta.url));

function runScript(script, args, { env, input }) {
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [script, ...args], { env, timeout: 20000 }, (error, stdout, stderr) =>
      error ? reject(error) : resolve({ stdout, stderr }));
    child.stdin.end(input ?? '');
  });
}

describe('plugin package', () => {
  const temp = useTempDir();

  it('should_ship_a_bundle_built_from_current_sources', async () => {
    const built = await bundleServer({ write: false });

    assert.equal(readFileSync(join(root, BUNDLE_PATH), 'utf8'), built.outputFiles[0].text);
  });

  it('should_drive_a_named_bot_through_its_profile', { timeout: 40000 }, async () => {
    const dataDir = join(temp.dir, 'data');
    const cliDir = join(temp.dir, 'cli dir');
    mkdirSync(join(dataDir, 'bots', 'work'), { recursive: true });
    mkdirSync(cliDir);
    writeFileSync(join(dataDir, 'bots', 'work', 'config.json'), JSON.stringify({ ownerOpenId: 'ou_fakeowner' }));
    const env = {
      ...process.env,
      CLAUDE_PLUGIN_ROOT: root,
      CLAUDE_PLUGIN_DATA: dataDir,
      CLAUDE_PLUGIN_OPTION_OWNER_OPEN_ID: 'ou_defaultowner',
      CLAUDE_PLUGIN_OPTION_LARK_CLI_PATH: installFakeLarkCli(cliDir),
    };
    const hook = (name, args) => runScript(join(root, 'scripts', 'session-hook.js'), [], {
      env, input: JSON.stringify({ hook_event_name: 'UserPromptExpansion', command_name: name, command_args: args, session_id: 's1' }),
    });
    await assert.rejects(() => hook('lark-channel:listen', '../up'), (error) => error.code === 2);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(root, BUNDLE_PATH)], env }));
    try {
      await hook('lark-channel:listen', 'work');
      const started = await client.callTool({ name: 'start_listening', arguments: { session_id: 's1', bot: 'work' } });
      assert.equal(started.isError, undefined, started.content[0].text);
      assert.match(started.content[0].text, /bots\/work"/);

      const waited = await runScript(join(root, 'scripts', 'lark-wait.js'), ['--data', join(dataDir, 'bots', 'work'), '--session', 's1'], { env });
      assert.match(waited.stdout, /ping from fake/);
      await client.callTool({ name: 'reply', arguments: { text: 'replied' } });
      await client.callTool({ name: 'notify', arguments: { text: 'notified' } });
    } finally {
      await client.close();
    }

    const calls = readFileSync(join(cliDir, 'calls.ndjson'), 'utf8').trim().split('\n').map(JSON.parse)
      .filter((call) => call.args[0] !== 'profile');
    assert.equal(calls.length, 3);
    assert.ok(calls.every((call) => call.args.join(' ').includes('--profile work')));
  });

  it('should_run_the_whole_flow_from_a_copy_without_node_modules', { timeout: 40000 }, async () => {
    const plugin = join(temp.dir, 'plugin copy');
    for (const part of ['dist', 'scripts', 'src', 'hooks', 'package.json']) cpSync(join(root, part), join(plugin, part), { recursive: true });
    const dataDir = join(temp.dir, 'data');
    const cliDir = join(temp.dir, 'cli dir');
    mkdirSync(dataDir);
    mkdirSync(cliDir);
    const env = {
      ...process.env,
      CLAUDE_PLUGIN_ROOT: plugin,
      CLAUDE_PLUGIN_DATA: dataDir,
      CLAUDE_PLUGIN_OPTION_OWNER_OPEN_ID: 'ou_fakeowner',
      CLAUDE_PLUGIN_OPTION_LARK_CLI_PATH: installFakeLarkCli(cliDir),
      CLAUDE_PLUGIN_OPTION_RETURN_CONTENT: 'full',
      CLAUDE_PLUGIN_OPTION_PHONE_APPROVAL: 'true',
      FAKE_LARK_APPROVAL: '允许',
    };
    const hook = (script, event) => runScript(join(plugin, 'scripts', script), [], { env, input: JSON.stringify(event) });
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(plugin, BUNDLE_PATH)], env }));
    try {
      const start = () => client.callTool({ name: 'start_listening', arguments: { session_id: 's1' } });
      assert.equal((await start()).isError, true);

      await hook('session-hook.js', { hook_event_name: 'UserPromptExpansion', command_name: 'lark-channel:listen', session_id: 's1' });
      const started = await start();
      assert.equal(started.isError, undefined, started.content[0].text);

      const waited = await runScript(join(plugin, 'scripts', 'lark-wait.js'), ['--data', dataDir, '--session', 's1'], { env });
      assert.match(waited.stdout, /ping from fake/);

      const request = { hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'echo fake' }, cwd: '/x' };
      assert.equal((await hook('permission-hook.js', { ...request, session_id: 'other' })).stdout, '');
      const approval = await hook('permission-hook.js', { ...request, session_id: 's1' });
      assert.deepEqual(JSON.parse(approval.stdout).hookSpecificOutput.decision, { behavior: 'allow' });

      await hook('stop-hook.js', { session_id: 'other', last_assistant_message: 'from another session' });
      await hook('stop-hook.js', { session_id: 's1', last_assistant_message: 'from the bound session' });
      await client.callTool({ name: 'reply', arguments: { text: 'replied' } });
      await hook('session-hook.js', { hook_event_name: 'UserPromptExpansion', command_name: 'lark-channel:stop', session_id: 's1' });
      const afterStop = await runScript(join(plugin, 'scripts', 'lark-wait.js'), ['--data', dataDir, '--session', 's1'], { env });
      assert.equal(afterStop.stdout, '');
    } finally {
      await client.close();
    }

    const sends = readFileSync(join(cliDir, 'calls.ndjson'), 'utf8').trim().split('\n').map(JSON.parse).filter((call) => call.args[0] === 'im');
    assert.ok(sends.every((call) => call.args.includes('--idempotency-key')));
    const inputs = sends.map((call) => call.input);
    assert.match(inputs[0], /echo fake/);
    assert.match(inputs[1], /允许 P\d{6}/);
    assert.match(inputs[2], /^已收到：允许/);
    assert.deepEqual(inputs.slice(3), ['from the bound session', 'replied']);
  });
});
