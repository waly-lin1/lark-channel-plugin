import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { installShutdown, parentIsAlive } from '../src/shutdown.js';
import { killProcessTree } from '../src/process-tree.js';
import { LarkCliGateway } from '../src/lark-cli-gateway.js';

function fakeProcess() {
  const proc = new EventEmitter();
  proc.stdin = new EventEmitter();
  proc.ppid = 4242;
  proc.exitCodes = [];
  proc.exit = (code) => proc.exitCodes.push(code);
  proc.kill = () => true;
  return proc;
}

function install(proc, overrides = {}) {
  const calls = { stop: 0, logs: [] };
  const shutdown = installShutdown({
    proc,
    stop: () => calls.stop++,
    log: (line) => calls.logs.push(line),
    parentCheckIntervalMs: 10,
    forceExitTimeoutMs: 50,
    ...overrides,
  });
  return { calls, shutdown };
}

test('should_stop_and_exit_when_stdin_closes', () => {
  const proc = fakeProcess();
  const { calls } = install(proc);
  proc.stdin.emit('close');
  assert.equal(calls.stop, 1);
  assert.deepEqual(proc.exitCodes, [0]);
});

test('should_stop_and_exit_when_stdin_ends', () => {
  const proc = fakeProcess();
  const { calls } = install(proc);
  proc.stdin.emit('end');
  assert.equal(calls.stop, 1);
});

for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
  test(`should_stop_and_exit_when_${signal}_received`, () => {
    const proc = fakeProcess();
    const { calls } = install(proc);
    proc.emit(signal);
    assert.equal(calls.stop, 1);
    assert.deepEqual(proc.exitCodes, [0]);
  });
}

test('should_stop_once_when_triggered_repeatedly', () => {
  const proc = fakeProcess();
  const { calls } = install(proc);
  proc.stdin.emit('end');
  proc.stdin.emit('close');
  proc.emit('SIGTERM');
  assert.equal(calls.stop, 1);
  assert.deepEqual(proc.exitCodes, [0]);
});

test('should_exit_when_stop_throws', () => {
  const proc = fakeProcess();
  const { calls } = install(proc, { stop: () => { throw new Error('boom'); } });
  proc.stdin.emit('close');
  assert.deepEqual(proc.exitCodes, [0]);
  assert.ok(calls.logs.some((line) => line.includes('boom')));
});

test('should_shutdown_when_parent_process_gone', async () => {
  const proc = fakeProcess();
  proc.kill = () => { throw Object.assign(new Error('no such process'), { code: 'ESRCH' }); };
  const { calls } = install(proc);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(calls.stop, 1);
  assert.deepEqual(proc.exitCodes, [0]);
});

test('should_keep_running_when_parent_alive', async () => {
  const proc = fakeProcess();
  const { calls, shutdown } = install(proc);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(calls.stop, 0);
  shutdown('test cleanup');
});

test('should_treat_eperm_as_parent_alive', () => {
  const kill = () => { throw Object.assign(new Error('denied'), { code: 'EPERM' }); };
  assert.equal(parentIsAlive(1, kill), true);
});

test('should_kill_tree_with_taskkill_when_windows', () => {
  const calls = [];
  killProcessTree(77, { platform: 'win32', spawnSync: (...args) => calls.push(args) });
  assert.deepEqual(calls[0].slice(0, 2), ['taskkill', ['/PID', '77', '/T', '/F']]);
});

test('should_kill_process_group_when_posix', () => {
  const calls = [];
  killProcessTree(77, { platform: 'linux', kill: (pid, sig) => calls.push([pid, sig]) });
  assert.deepEqual(calls, [[-77, 'SIGKILL']]);
});

test('should_kill_consumer_tree_when_gateway_stops', () => {
  const killed = [];
  const child = new EventEmitter();
  child.pid = 555;
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  const gateway = new LarkCliGateway(
    {
      bin: 'lark-cli', identity: 'bot', selfOpenId: 'ou_x', pollIntervalMs: 1000,
      spawn: () => child,
      killOptions: { platform: 'linux', kill: (pid, sig) => killed.push([pid, sig]) },
    },
    () => {},
  );
  gateway.start(() => {});
  gateway.stop();
  assert.deepEqual(killed, [[-555, 'SIGKILL']]);
});

test('should_stop_cleanly_when_inbound_disabled', () => {
  const gateway = new LarkCliGateway({ bin: 'lark-cli', identity: 'bot', selfOpenId: 'ou_x', pollIntervalMs: 1000 }, () => {});
  assert.doesNotThrow(() => gateway.stop());
});
