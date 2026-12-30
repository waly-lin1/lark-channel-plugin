import { closeSync, fstatSync, openSync, readSync } from 'node:fs';

const FIRST_WINDOW_BYTES = 256 * 1024;
const MAX_WINDOW_BYTES = 8 * 1024 * 1024;
const TAIL_MATCH_LENGTH = 200;
const CONTAINED_MATCH_MIN_LENGTH = 40;
const SYSTEM_REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/g;

function readTailLines(path, maxBytes) {
  const descriptor = openSync(path, 'r');
  try {
    const { size } = fstatSync(descriptor);
    const start = Math.max(0, size - maxBytes);
    const buffer = Buffer.alloc(size - start);
    const read = readSync(descriptor, buffer, 0, buffer.length, start);
    const lines = buffer.subarray(0, read).toString('utf8').split('\n');
    return { lines: start > 0 ? lines.slice(1) : lines, truncated: start > 0 };
  } finally {
    closeSync(descriptor);
  }
}

function textBlocks(content) {
  if (typeof content === 'string') return [content];
  if (!Array.isArray(content)) return [];
  return content.filter((block) => block?.type === 'text').map((block) => String(block.text ?? ''));
}

function startsTurn(entry) {
  if (entry.isMeta) return false;
  const content = entry.message?.content;
  if (Array.isArray(content) && content.some((block) => block?.type === 'tool_result')) return false;
  return Boolean(textBlocks(content).join('\n').replace(SYSTEM_REMINDER, '').trim());
}

function parseEntry(line) {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

function scanLastTurn(path, windowBytes) {
  const { lines, truncated } = readTailLines(path, windowBytes);
  const parts = [];
  for (let index = lines.length - 1; index >= 0; index--) {
    const entry = parseEntry(lines[index]);
    if (!entry || entry.isSidechain) continue;
    if (entry.subtype === 'stop_hook_summary') return { parts, complete: true };
    if (entry.type === 'user' && startsTurn(entry)) return { parts, complete: true };
    if (entry.type !== 'assistant') continue;
    const texts = textBlocks(entry.message?.content).filter((text) => text.trim());
    if (texts.length) parts.unshift(texts.join('\n'));
  }
  return { parts, complete: !truncated };
}

export function readLastTurn(path) {
  for (let size = FIRST_WINDOW_BYTES; ; size *= 2) {
    const turn = scanLastTurn(path, Math.min(size, MAX_WINDOW_BYTES));
    if (turn.complete || size >= MAX_WINDOW_BYTES) return turn;
  }
}

const withoutSpaces = (text) => text.replace(/\s+/g, '');

export function tailMatches(transcriptText, payloadText) {
  const transcript = withoutSpaces(transcriptText);
  const payload = withoutSpaces(payloadText);
  if (!payload) return false;
  const length = Math.min(TAIL_MATCH_LENGTH, payload.length);
  if (transcript.length >= length && transcript.endsWith(payload.slice(-length))) return true;
  return payload.length >= CONTAINED_MATCH_MIN_LENGTH && transcript.includes(payload);
}
