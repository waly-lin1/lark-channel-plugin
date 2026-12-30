import { randomInt } from 'node:crypto';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataFiles, readJson, removeFile } from './data-files.js';

const APPROVAL_REPLY = /^\s*(允许|同意|拒绝|yes|no|y|n)(?:\s*(p?)(\d*))?\s*$/i;
const ALLOWING_WORDS = ['允许', '同意', 'yes', 'y'];
const CODE_DIGITS = 6;

export function parseApprovalReply(text) {
  const match = APPROVAL_REPLY.exec(String(text ?? ''));
  if (!match) return undefined;
  const [, word, prefix, digits] = match;
  return {
    allow: ALLOWING_WORDS.includes(word.toLowerCase()),
    code: prefix && digits.length === CODE_DIGITS ? `P${digits}` : undefined,
  };
}

const requestFile = (dataDir, code) => join(dataFiles(dataDir).approvals, `${code}.json`);
const verdictFile = (dataDir, code) => join(dataFiles(dataDir).approvals, `${code}.verdict`);

function pendingRequests(dataDir, now) {
  let names;
  try {
    names = readdirSync(dataFiles(dataDir).approvals);
  } catch {
    return [];
  }
  return names
    .filter((name) => name.endsWith('.json'))
    .map((name) => ({ code: name.slice(0, -'.json'.length), ...readJson(join(dataFiles(dataDir).approvals, name)) }))
    .filter((request) => {
      if (request.expiresAt > now) return true;
      closeRequest(dataDir, request.code);
      return false;
    });
}

export function hasPendingRequest(dataDir, sessionId, now = Date.now()) {
  return pendingRequests(dataDir, now).some((request) => request.sessionId === sessionId);
}

export function openRequest(dataDir, { sessionId, lifetimeMs, now = Date.now() }) {
  mkdirSync(dataFiles(dataDir).approvals, { recursive: true });
  pendingRequests(dataDir, now);
  const code = `P${String(randomInt(0, 10 ** CODE_DIGITS)).padStart(CODE_DIGITS, '0')}`;
  writeFileSync(requestFile(dataDir, code), JSON.stringify({ sessionId, expiresAt: now + lifetimeMs }), { flag: 'wx' });
  return code;
}

export function answerRequest(dataDir, { code, sessionId, allow, now = Date.now() }) {
  const request = readJson(requestFile(dataDir, code));
  if (!request || request.sessionId !== sessionId || request.expiresAt <= now) return false;
  try {
    writeFileSync(verdictFile(dataDir, code), JSON.stringify({ allow }), { flag: 'wx' });
    return true;
  } catch {
    return false;
  }
}

export function readVerdict(dataDir, code) {
  return readJson(verdictFile(dataDir, code));
}

export function closeRequest(dataDir, code) {
  removeFile(requestFile(dataDir, code));
  removeFile(verdictFile(dataDir, code));
}
