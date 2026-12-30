import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export function dataFiles(dataDir) {
  const at = (...parts) => join(dataDir, ...parts);
  return {
    config: at('config.json'),
    binding: at('binding.json'),
    ticket: (sessionId) => at('tickets', `${sessionId}.json`),
    approvals: at('approvals'),
    inbox: at('inbox.ndjson'),
    offset: at('inbox.offset'),
    waiterOwner: at('waiter.owner'),
    ledger: at('report-ledger.json'),
    outbox: at('outbox'),
    reportLog: at('report.log'),
  };
}

export function readText(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
}

export function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

export function writeTextAtomic(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, text);
  renameSync(temporary, file);
}

export function writeJson(file, value) {
  writeTextAtomic(file, JSON.stringify(value));
}

export function removeFile(file) {
  rmSync(file, { force: true });
}
