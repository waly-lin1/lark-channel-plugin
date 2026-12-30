import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dataFiles, readJson, readText, writeJson, writeTextAtomic } from './data-files.js';
import { isSessionListening } from './session-binding.js';

const POLL_INTERVAL_MS = 1000;
const NEWLINE = 0x0a;

function readSnapshot(file) {
  try {
    return readFileSync(file);
  } catch {
    return undefined;
  }
}

function completeEnd(buffer) {
  return buffer.lastIndexOf(NEWLINE) + 1;
}

function headId(buffer) {
  const firstBreak = buffer.indexOf(NEWLINE);
  return firstBreak < 0 ? null : createHash('sha1').update(buffer.subarray(0, firstBreak)).digest('hex');
}

function linesAfter(buffer, from) {
  return buffer.subarray(from, Math.max(from, completeEnd(buffer))).toString('utf8');
}

export function positionAtEnd(inboxFile) {
  const snapshot = readSnapshot(inboxFile);
  return snapshot ? { offset: completeEnd(snapshot), head: headId(snapshot) } : { offset: 0, head: null };
}

export function readFresh(inboxFile, { offset, head }) {
  const snapshot = readSnapshot(inboxFile);
  if (!snapshot) return undefined;
  const currentHead = headId(snapshot);
  const end = completeEnd(snapshot);
  let fresh = '';
  let from = offset;
  if (head !== null && head !== currentHead) {
    const rotated = readSnapshot(`${inboxFile}.1`);
    if (rotated && headId(rotated) === head) fresh += linesAfter(rotated, offset);
    from = 0;
  } else if (end < offset) {
    from = 0;
  }
  fresh += linesAfter(snapshot, from);
  return { fresh, position: { offset: end, head: currentHead } };
}

export async function waitForMessages({
  dataDir,
  sessionId,
  reset = false,
  deliver = async () => {},
  pollIntervalMs = POLL_INTERVAL_MS,
  isListening = () => isSessionListening(dataDir, sessionId),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  const files = dataFiles(dataDir);
  const token = randomUUID();
  writeTextAtomic(files.waiterOwner, token);
  const isOwner = () => readText(files.waiterOwner) === token && isListening();
  if (reset || !readJson(files.offset)) writeJson(files.offset, positionAtEnd(files.inbox));

  while (isOwner()) {
    const result = readFresh(files.inbox, readJson(files.offset) ?? { offset: 0, head: null });
    if (result) {
      if (!isOwner()) break;
      if (result.fresh) await deliver(result.fresh);
      writeJson(files.offset, result.position);
      if (result.fresh) return result.fresh;
    }
    await sleep(pollIntervalMs);
  }
  return '';
}
