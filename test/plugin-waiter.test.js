import assert from 'node:assert/strict';
import { appendFileSync, renameSync, writeFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { dataFiles } from '../src/plugin/data-files.js';
import { positionAtEnd, readFresh, waitForMessages } from '../src/plugin/inbox-waiter.js';
import { useTempDir } from './support/temp-dir.js';

describe('inbox waiter', () => {
  const temp = useTempDir();
  const inbox = () => dataFiles(temp.dir).inbox;
  const wait = (extra = {}) =>
    waitForMessages({ dataDir: temp.dir, sessionId: 's1', isListening: () => true, pollIntervalMs: 1, sleep: () => new Promise((resolve) => setTimeout(resolve, 2)), ...extra });
  const later = (action) => setTimeout(action, 15);

  it('should_skip_old_lines_on_reset_and_return_only_complete_new_lines', async () => {
    writeFileSync(inbox(), 'old\n');
    later(() => appendFileSync(inbox(), 'new\npart'));

    assert.equal(await wait({ reset: true }), 'new\n');
    later(() => appendFileSync(inbox(), 'ial\n'));
    assert.equal(await wait(), 'partial\n');
  });

  it('should_keep_lines_written_between_two_waits', async () => {
    writeFileSync(inbox(), 'old\n');
    later(() => appendFileSync(inbox(), 'first\n'));
    await wait({ reset: true });
    appendFileSync(inbox(), 'between\n');

    assert.equal(await wait(), 'between\n');
  });

  it('should_keep_offset_until_content_is_delivered', async () => {
    writeFileSync(inbox(), '');
    later(() => appendFileSync(inbox(), 'kept\n'));
    await assert.rejects(() => wait({ reset: true, deliver: async () => { throw new Error('pipe closed'); } }), /pipe closed/);
    const delivered = [];

    assert.equal(await wait({ deliver: async (text) => delivered.push(text) }), 'kept\n');
    assert.deepEqual(delivered, ['kept\n']);
  });

  it('should_read_unseen_lines_across_rotation', () => {
    writeFileSync(inbox(), 'a\n');
    const position = positionAtEnd(inbox());
    appendFileSync(inbox(), 'b\n');
    renameSync(inbox(), `${inbox()}.1`);
    writeFileSync(inbox(), 'c\n');

    assert.equal(readFresh(inbox(), position).fresh, 'b\nc\n');
  });

  it('should_restart_from_top_when_file_is_truncated', () => {
    writeFileSync(inbox(), 'a\nbbbb\n');
    const position = positionAtEnd(inbox());
    writeFileSync(inbox(), 'a\n');

    assert.equal(readFresh(inbox(), position).fresh, 'a\n');
  });

  it('should_exit_empty_when_replaced_by_a_newer_waiter', async () => {
    const older = wait({ reset: true });
    await new Promise((resolve) => setTimeout(resolve, 10));
    const newer = wait();
    later(() => appendFileSync(inbox(), 'x\n'));

    assert.equal(await older, '');
    assert.equal(await newer, 'x\n');
  });

  it('should_exit_empty_when_listening_is_released', async () => {
    let listening = true;
    later(() => (listening = false));

    assert.equal(await wait({ isListening: () => listening }), '');
  });
});
