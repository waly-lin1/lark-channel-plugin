import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { botDir } from './bot.js';
import { dataFiles, readJson, readText, removeFile, writeJson, writeTextAtomic } from './data-files.js';
import { createSender, idempotencyKey, MIN_SEND_WINDOW_MS } from './lark-sender.js';
import { splitMarkdown, toLarkMarkdown } from './markdown.js';
import { resolveReplyText } from './reply-text.js';
import { findSessionBot, isSessionListening } from './session-binding.js';
import { resolveSettings, RETURN_FULL } from './settings.js';

export const SILENT_MARKER = '[rearm]';
export const COMPLETION_NOTICE = 'Claude Code 本轮回复已完成';

const BUDGET_MS = 40000;
const DUPLICATE_WINDOW_MS = 600000;
const PENDING_WINDOW_MS = 120000;
const LEDGER_TTL_MS = 86400000;
const LEDGER_MAX_ENTRIES = 200;
const OUTBOX_MAX_AGE_MS = 3300000;
const STALE_CLAIM_MS = 600000;
const LOG_MAX_LINES = 100;
const REPORT_FORMATS = ['--markdown', '--text'];

function reserve(files, key, now) {
  const ledger = readJson(files.ledger) ?? {};
  const entry = ledger[key];
  if (entry && now - entry.at < (entry.state === 'pending' ? PENDING_WINDOW_MS : DUPLICATE_WINDOW_MS)) return false;
  record(files, key, 'pending', now);
  return true;
}

function record(files, key, state, now) {
  const ledger = { ...readJson(files.ledger), [key]: { state, at: now } };
  const recent = Object.entries(ledger)
    .filter(([, entry]) => now - entry.at <= LEDGER_TTL_MS)
    .sort(([, left], [, right]) => right.at - left.at)
    .slice(0, LEDGER_MAX_ENTRIES);
  writeJson(files.ledger, Object.fromEntries(recent));
}

function queue(files, messages, now) {
  mkdirSync(files.outbox, { recursive: true });
  messages.forEach(({ text, key }, index) => {
    writeFileSync(join(files.outbox, `${now}-${String(index).padStart(3, '0')}-${key}.msg`), text);
  });
}

const queuedKey = (name) => name.replace(/\.msg$/, '').split('-')[2];

function listOutbox(files) {
  try {
    return readdirSync(files.outbox).sort();
  } catch {
    return [];
  }
}

async function flushOutbox(files, sender, { receiveId, now, remainingMs }) {
  const age = (path) => now() - statSync(path).mtimeMs;
  for (const name of listOutbox(files).filter((entry) => entry.endsWith('.sending'))) {
    const path = join(files.outbox, name);
    if (age(path) > STALE_CLAIM_MS) renameSync(path, path.replace(/\.sending$/, ''));
  }
  for (const name of listOutbox(files).filter((entry) => entry.endsWith('.msg'))) {
    const path = join(files.outbox, name);
    if (age(path) > OUTBOX_MAX_AGE_MS) {
      removeFile(path);
      continue;
    }
    if (remainingMs() < MIN_SEND_WINDOW_MS + 2000) return;
    const claimed = `${path}.sending`;
    renameSync(path, claimed);
    if (!(await sender.sendOnce({ receiveId, text: readText(claimed), key: queuedKey(name), formats: REPORT_FORMATS }))) {
      renameSync(claimed, path);
      return;
    }
    removeFile(claimed);
  }
}

function appendLog(files, line) {
  const previous = (readText(files.reportLog) ?? '').split('\n').filter(Boolean);
  writeTextAtomic(files.reportLog, `${[...previous, line].slice(-LOG_MAX_LINES).join('\n')}\n`);
}

export async function reportStop(payload, {
  dataDir,
  env,
  run,
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  isListening = isSessionListening,
}) {
  const bot = findSessionBot(dataDir, payload.session_id, isListening);
  if (bot === undefined) return 'not listening';
  const answer = String(payload.last_assistant_message ?? '');
  if (answer.trim().startsWith(SILENT_MARKER)) return 'silent';

  const startedAt = now();
  const remainingMs = () => BUDGET_MS - (now() - startedAt);
  const files = dataFiles(botDir(dataDir, bot));
  const finish = (result, chunkCount = 0) => {
    appendLog(files, `${new Date(now()).toISOString()} ${result} chunks=${chunkCount}`);
    return result;
  };

  const settings = resolveSettings(env, dataDir, bot);
  if (!settings.ownerOpenId) return finish('missing owner open_id');
  const receiveId = settings.ownerOpenId;
  const sender = createSender({ larkCliBin: settings.larkCliBin, profile: bot, run, sleep, remainingMs });
  await flushOutbox(files, sender, { receiveId, now, remainingMs });

  const message = settings.returnContent === RETURN_FULL
    ? toLarkMarkdown(await resolveReplyText(payload, { sleep }))
    : COMPLETION_NOTICE;
  if (!message) return finish('no assistant text');

  const chunks = splitMarkdown(message);
  const key = createHash('sha256').update(`${payload.session_id}|${answer}|${message}`).digest('hex');
  if (!reserve(files, key, now())) return finish('duplicate');

  const deliveryId = `${payload.prompt_id ?? randomUUID()}|${key}`;
  const messages = chunks.map((text, index) => ({ receiveId, text, key: idempotencyKey(deliveryId, index), formats: REPORT_FORMATS }));
  let sent = 0;
  while (sent < messages.length && remainingMs() >= MIN_SEND_WINDOW_MS && (await sender.send(messages[sent]))) sent++;
  const delivered = sent === messages.length;
  if (!delivered) queue(files, messages.slice(sent), now());
  record(files, key, delivered ? 'sent' : 'queued', now());
  return finish(delivered ? 'sent' : 'queued', chunks.length);
}
