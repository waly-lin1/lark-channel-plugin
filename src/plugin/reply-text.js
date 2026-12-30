import { existsSync } from 'node:fs';
import { readLastTurn, tailMatches } from './transcript.js';

const TRANSCRIPT_RETRIES = 3;
const TRANSCRIPT_RETRY_MS = 400;
const MISSING_PAYLOAD_WAIT_MS = 1500;

function tryReadTurn(path) {
  try {
    return readLastTurn(path);
  } catch {
    return undefined;
  }
}

export async function resolveReplyText(payload, { sleep }) {
  const payloadText = String(payload.last_assistant_message ?? '');
  const path = payload.transcript_path;
  const hasTranscript = Boolean(path) && existsSync(path);
  if (!payloadText.trim()) {
    await sleep(MISSING_PAYLOAD_WAIT_MS);
    return hasTranscript ? (tryReadTurn(path)?.parts.join('\n\n') ?? '') : '';
  }
  if (!hasTranscript) return payloadText;
  let turn;
  for (let attempt = 0; attempt <= TRANSCRIPT_RETRIES; attempt++) {
    turn = tryReadTurn(path);
    if (turn?.parts.length && tailMatches(turn.parts.at(-1), payloadText)) return turn.parts.join('\n\n');
    if (attempt < TRANSCRIPT_RETRIES) await sleep(TRANSCRIPT_RETRY_MS);
  }
  return turn?.complete && turn.parts.length ? [...turn.parts, payloadText].join('\n\n') : payloadText;
}
