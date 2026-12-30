import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { toInboxPostText } from './post-text.js';

const MAX_TEXT_LENGTH = 2000;
const MAX_FILE_BYTES = 1024 * 1024;
const MESSAGE_HASH_LENGTH = 10;
const ELLIPSIS = '…';
const TEXT_MESSAGE_TYPE = 'text';
const POST_MESSAGE_TYPE = 'post';
const READABLE_MESSAGE_TYPES = [undefined, TEXT_MESSAGE_TYPE, POST_MESSAGE_TYPE];
const P2P_CHAT_TYPE = 'p2p';

export class InboxWriter {
  constructor({ file, log, now = () => new Date() }) {
    this.file = file;
    this.log = log;
    this.now = now;
  }

  accepts({ chatType }) {
    return chatType === undefined || chatType === P2P_CHAT_TYPE;
  }

  append(event) {
    if (!this.accepts(event)) return;
    const line = JSON.stringify({
      ts: this.now().toISOString(),
      text: describeText(event),
      msg: shortHash(event.messageId),
    });
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      this.rotateIfFull();
      appendFileSync(this.file, `${line}\n`);
    } catch (error) {
      this.log(`inbox write failed: ${error.message}`);
    }
  }

  rotateIfFull() {
    let size;
    try {
      size = statSync(this.file).size;
    } catch {
      return;
    }
    if (size > MAX_FILE_BYTES) renameSync(this.file, `${this.file}.1`);
  }
}

function describeText({ messageType, text }) {
  if (!READABLE_MESSAGE_TYPES.includes(messageType)) {
    return `[non-text message type=${messageType}]`;
  }
  const raw = String(text ?? '');
  const value = messageType === POST_MESSAGE_TYPE ? toInboxPostText(raw) : raw;
  return value.length > MAX_TEXT_LENGTH ? value.slice(0, MAX_TEXT_LENGTH) + ELLIPSIS : value;
}

function shortHash(messageId) {
  return createHash('sha256').update(String(messageId)).digest('hex').slice(0, MESSAGE_HASH_LENGTH);
}
